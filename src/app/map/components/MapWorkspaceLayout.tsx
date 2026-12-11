'use client';
import * as React from 'react';
import { PANEL_SIZES, mapCanvasMinimum, workspaceColumns, workspaceSheetHeight, type SheetMode, type WorkspaceKind, type WorkspaceView } from '../workspace/workspaceState';
import { WorkspacePanelContext } from './WorkspacePanelHeader';
import { useMapReadingState } from '../workspace/continuity';
import { hasMapEscapeDialog } from '../workspace/escape';
import { useSurfaceMotion, useSurfacePresence } from '../runtime/workspaceMotion';

type ResearchView = Extract<WorkspaceView, { kind: 'submarket' }>;

type Props = {
  left: React.ReactNode; right: React.ReactNode; children: React.ReactNode;
  leftOpen: boolean; rightOpen: boolean; focus: boolean; width?: number; kind?: WorkspaceKind;
  onWidthChange: (width: number) => void; backLabel?: string | null; onBack?: () => void;
  contentKey?: string; contentPending?: boolean; researchView?: ResearchView;
};
export function MapWorkspaceLayout({ left, right, children, leftOpen, rightOpen, focus, width, kind = 'list', onWidthChange, backLabel, onBack, contentKey = kind, contentPending = false, researchView }: Props) {
  const root = React.useRef<HTMLDivElement>(null);
  const rightRef = React.useRef<HTMLElement>(null);
  const leftRef = React.useRef<HTMLElement>(null);
  const [available, setAvailable] = React.useState({ width: 0, height: 0 });
  const [summary, setSummary] = React.useState(200);
  const [measuredKey, setMeasuredKey] = React.useState('');
  const [modes, setModes] = useMapReadingState<Partial<Record<WorkspaceKind | 'filters', SheetMode>>>('sheetModes', {});
  const [previousModes, setPreviousModes] = useMapReadingState<Partial<Record<WorkspaceKind | 'filters', SheetMode>>>('previousSheetModes', {});
  const [leftPriority, setLeftPriority] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);
  const dragRef = React.useRef<{ start: number; width: number } | null>(null);
  React.useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const update = () => {
      const bounds = el.getBoundingClientRect();
      setAvailable(previous => previous.width === bounds.width && previous.height === bounds.height ? previous : { width: bounds.width, height: bounds.height });
    };
    update();
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', update); return () => window.removeEventListener('resize', update); }
    const observer = new ResizeObserver(update); observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const navigation = React.useRef({ leftOpen, rightOpen, kind });
  React.useEffect(() => {
    const previous = navigation.current;
    if (leftOpen && !previous.leftOpen) setLeftPriority(true);
    if (rightOpen && (!previous.rightOpen || previous.kind !== kind)) setLeftPriority(false);
    navigation.current = { leftOpen, rightOpen, kind };
  }, [leftOpen, rightOpen, kind]);
  const researchKey = rightOpen && kind === 'submarket' ? researchView ?? contentKey : null;
  const [researchMode, setResearchMode] = React.useState<{ key: ResearchView | string | null; mode: SheetMode; previous: SheetMode }>({
    key: researchKey, mode: 'full', previous: 'compact',
  });
  // Explicit reopens get a new view. Returning from a project keeps the
  // original view and its reading mode.
  const nextResearchKey = rightOpen ? researchKey ?? researchMode.key : null;
  if (nextResearchKey !== researchMode.key) setResearchMode({ key: nextResearchKey, mode: 'full', previous: 'compact' });
  const submarketMode = researchMode.key === researchKey ? researchMode.mode : 'full';
  const fullResearch = researchKey !== null && !focus && submarketMode === 'full';
  const desired = workspaceColumns(available.width, leftOpen && !focus, rightOpen && !focus, width, kind, available.height);
  const showLeftFirst = !fullResearch && leftOpen && !focus && (!rightOpen || leftPriority);
  const columns = leftPriority && desired.leftCollapsed ? workspaceColumns(available.width, leftOpen && !focus, false, width, kind, available.height) : desired;
  const leftVisible = leftOpen && !focus && (columns.compact ? showLeftFirst : columns.left > 0);
  const rightVisible = fullResearch || (rightOpen && !focus && (!columns.compact || !showLeftFirst) && !(leftPriority && desired.leftCollapsed));
  const modeKey = leftVisible && (columns.compact || !rightVisible) ? 'filters' : kind;
  const mode = modeKey === 'submarket' ? submarketMode : modes[modeKey] ?? 'compact';
  const previousMode = modeKey === 'submarket' ? researchMode.previous : previousModes[modeKey] ?? 'compact';
  // Compact research/full research render different reading surfaces. Don't
  // issue a camera target against the previous surface's mobile measurement.
  const summaryKey = `${leftVisible ? 'left' : 'right'}:${contentKey}${modeKey === 'submarket' ? `:${mode}` : ''}`;
  const setMode = React.useCallback((next: SheetMode) => {
    if (modeKey === 'submarket') {
      setResearchMode(current => ({ ...current, mode: next, previous: next === 'full' && current.mode !== 'full' ? current.mode : current.previous }));
      if (next === 'full') setLeftPriority(false);
      return;
    }
    if (next === 'full' && mode !== 'full') setPreviousModes(old => ({ ...old, [modeKey]: mode }));
    setModes(previous => ({ ...previous, [modeKey]: next }));
  }, [mode, modeKey, setModes, setPreviousModes]);
  const restoreMode = React.useCallback(() => setMode(previousMode), [setMode, previousMode]);

  React.useLayoutEffect(() => {
    const aside = leftVisible ? leftRef.current : rightRef.current;
    if (!aside || (!leftVisible && !rightVisible)) return;
    if (contentPending) { setMeasuredKey(''); return; }
    let frame = 0;
    let candidate: number | null = null;
    const read = () => {
        // A visible scroller can temporarily be 0px tall before its first content measurement.
        const visible = (selector: string) => Array.from(aside.querySelectorAll<HTMLElement>(selector)).find(el => !el.closest('[hidden], .hidden, [aria-hidden="true"]'));
        const header = visible('.workspace-panel-header');
        const scroller = visible('.workspace-scroll');
        const marker = visible('[data-workspace-summary]');
        // A lazy list's loading placeholder has no reading geometry yet. Keep
        // the previous sheet rather than shrinking and expanding it in succession.
        if (['list', 'compare', 'submarket', 'building'].includes(kind) && (!scroller || !header || !scroller.offsetWidth || !header.offsetHeight)) return;
        // Read layout coordinates, independent of the surface's interrupted
        // transform. Measuring animated rectangles can feed motion back into
        // the sheet height and trigger a second camera target.
        const layoutTop = (element: HTMLElement) => {
          let top = 0;
          for (let node: HTMLElement | null = element; node; node = node.offsetParent as HTMLElement | null) top += node.offsetTop;
          return top;
        };
        const asideTop = layoutTop(aside);
        const prefix = Math.max(header?.offsetHeight || 52, scroller ? layoutTop(scroller) - asideTop : 0);
        let height = prefix + Math.min(scroller?.scrollHeight ?? aside.scrollHeight, 240);
        if (marker) height = layoutTop(marker) + marker.offsetHeight - asideTop + 12;
        if (kind === 'list' || kind === 'compare') height = prefix + Math.min(scroller?.scrollHeight ?? 0, 160);
        const firstResult = !leftVisible && kind === 'list' ? visible('.workspace-result-record .workspace-list-row') : null;
        if (firstResult) height = layoutTop(firstResult) + firstResult.offsetHeight - asideTop + 4;
        // Publish geometry only after consecutive layout reads agree. This
        // coalesces lazy content/header commits before any camera is issued.
        if (candidate === null || Math.abs(candidate - height) >= 1) { candidate = height; frame = requestAnimationFrame(read); return; }
        setSummary(previous => Math.abs(previous - height) < 1 ? previous : height);
        setMeasuredKey(summaryKey);
    };
    const measure = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(read); };
    measure();
    const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    aside.querySelectorAll('.workspace-panel-header, [data-workspace-summary], .workspace-scroll > div, .workspace-list-tools').forEach(el => resize?.observe(el));
    const mutations = new MutationObserver(measure);
    mutations.observe(aside, { childList: true, subtree: true, characterData: true });
    return () => { cancelAnimationFrame(frame); resize?.disconnect(); mutations.disconnect(); };
  }, [kind, leftVisible, rightVisible, columns.compact, summaryKey, contentPending]);

  const sheetHeight = workspaceSheetHeight(available.height, summary, mode, modeKey);
  const range = PANEL_SIZES[kind];
  const displayWidth = columns.right;
  // A wider right pane may temporarily yield the left pane; the user's width
  // should not be permanently capped by a filter that can be restored later.
  const maxWidth = kind === 'submarket' ? desired.maxRight : Math.min(range.max, Math.floor(available.width - mapCanvasMinimum(available.width)));
  const resizeTo = (requested: number) => {
    const next = Math.max(range.min, Math.min(maxWidth, requested));
    // A no-op at the viewport limit must not replace a wider saved preference.
    if (kind !== 'submarket' || Math.abs(next - displayWidth) >= 1) onWidthChange(next);
  };
  const expanded = mode === 'full' && (rightVisible || leftVisible);
  const accessibleLeft = leftVisible && (!expanded || modeKey === 'filters');
  const accessibleRight = rightVisible && (!expanded || modeKey !== 'filters');
  const lastGeometry = React.useRef({ right: width ?? range.initial, left: 280, height: sheetHeight });
  if (accessibleRight) lastGeometry.current.right = expanded ? available.width : displayWidth;
  if (accessibleLeft) lastGeometry.current.left = columns.left || 280;
  if (accessibleLeft || accessibleRight) lastGeometry.current.height = expanded ? available.height : sheetHeight;
  const rightPresence = useSurfacePresence(accessibleRight, right);
  const leftPresence = useSurfacePresence(accessibleLeft, left);
  useSurfaceMotion(rightRef, accessibleRight, columns.compact, `${kind}:${mode}:${displayWidth}:${columns.compact ? sheetHeight : 0}`, { disabled: dragging });
  useSurfaceMotion(leftRef, accessibleLeft, columns.compact, `${mode}:${columns.left}:${columns.compact ? sheetHeight : 0}`, { disabled: dragging });
  React.useEffect(() => {
    if (!expanded) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || hasMapEscapeDialog() || document.querySelector('.map-disclosure[open], [data-map-related-leases], [data-building-metrics-edit], #__colliers_contact_modal_overlay')) return;
      event.preventDefault(); event.stopPropagation(); restoreMode();
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [expanded, restoreMode]);
  const focusState = React.useRef({ left: false, right: false, leftOrigin: null as HTMLElement | null, rightOrigin: null as HTMLElement | null });
  const panelFocused = React.useRef({ left: false, right: false });
  React.useLayoutEffect(() => {
    const state = focusState.current;
    const active = document.activeElement;
    const scope = root.current?.closest('.map-workbench') ?? root.current;
    for (const side of ['left', 'right'] as const) {
      const open = side === 'left' ? accessibleLeft : accessibleRight;
      const aside = side === 'left' ? leftRef.current : rightRef.current;
      const originKey = side === 'left' ? 'leftOrigin' : 'rightOrigin';
      if (open && !state[side]) state[originKey] = active instanceof HTMLElement && active !== document.body && !aside?.contains(active) ? active : null;
      if (!open && state[side] && (aside?.contains(active) || panelFocused.current[side] && active === document.body)) {
        const origin = state[originKey];
        const fallback = side === 'left' ? '.workspace-restore-filter, [aria-label="筛选"]' : '[aria-label="项目列表"], input[type="search"]';
        // Research closes into a different zoom tier, where its original bubble disappears.
        const returnable = origin?.isConnected && !origin.closest('[inert], [aria-hidden="true"], [hidden], .map-submarket-bubble');
        const target = returnable ? origin : scope?.querySelector<HTMLElement>(fallback);
        target?.focus({ preventScroll: true });
        panelFocused.current[side] = false;
      }
      state[side] = open;
    }
  }, [accessibleLeft, accessibleRight]);
  const fullscreenReading = expanded && accessibleRight && (kind === 'submarket' || kind === 'building');
  React.useLayoutEffect(() => {
    if (!expanded) return;
    const workbench = root.current?.closest('.map-workbench-page');
    // Disclosure content is portalled, so hiding the toolbar alone cannot dismiss it.
    const hiddenDisclosures = fullscreenReading
      ? '.map-workbench-tools .map-disclosure[open], aside[inert] .map-disclosure[open]'
      : 'aside[inert] .map-disclosure[open]';
    workbench?.querySelectorAll<HTMLDetailsElement>(hiddenDisclosures)
      .forEach(details => { details.open = false; });
    const aside = accessibleRight ? rightRef.current : leftRef.current;
    if (!aside || aside.contains(document.activeElement)) return;
    // Leave focus available for the restored building title while its detail is loading.
    const target = kind === 'building' ? aside.querySelector<HTMLElement>('.workspace-building .workspace-panel-header h2') : aside;
    target?.focus({ preventScroll: true });
  }, [expanded, accessibleRight, contentKey, fullscreenReading, kind]);
  const blurPanel = (side: 'left' | 'right', event: React.FocusEvent<HTMLElement>) => {
    if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) panelFocused.current[side] = false;
  };
  const finishDrag = () => { dragRef.current = null; setDragging(false); };
  return <div ref={root} className="map-workspace-layout" data-compact={columns.compact || undefined}
    data-header-only={columns.compact && mode === 'compact' && (modeKey === 'submarket' || modeKey === 'building') && available.height > 0 && sheetHeight <= 52 || undefined}
    data-short-stage={columns.compact && available.height > 0 && available.height < 320 || undefined}
    data-expanded={expanded || undefined} data-fullscreen-reading={fullscreenReading || undefined}
    data-dragging={dragging || undefined} data-left-priority={showLeftFirst || undefined}
    data-map-layout-ready={!columns.compact || (!leftVisible && !rightVisible) || !contentPending && measuredKey === summaryKey ? 'true' : 'false'}
    style={{ '--workspace-left': `${columns.left}px`, '--workspace-right': `${columns.right}px`, '--workspace-sheet-height': `${sheetHeight}px`, '--workspace-exit-right': `${lastGeometry.current.right}px`, '--workspace-exit-left': `${lastGeometry.current.left}px`, '--workspace-exit-height': `${lastGeometry.current.height}px`, '--workspace-map-left': `${!columns.compact && accessibleLeft ? columns.left : 0}px`, '--workspace-map-right': `${!columns.compact && accessibleRight ? displayWidth : 0}px`, '--workspace-map-bottom': `calc(${columns.compact && (accessibleLeft || accessibleRight) ? sheetHeight : 0}px + var(--workspace-attribution-height))` } as React.CSSProperties}>
    <WorkspacePanelContext.Provider value={columns.compact ? { compact: true, mode: modes.filters ?? 'compact', setMode, restore: restoreMode } : null}>
      <aside ref={leftRef} tabIndex={-1} className="map-workspace-left" data-open={accessibleLeft || undefined}
        data-map-focus-left={!columns.compact || undefined} data-map-focus-bottom={columns.compact || undefined}
        onFocusCapture={() => { panelFocused.current.left = true; }} onBlurCapture={event => blurPanel('left', event)}
        data-exiting={leftPresence.exiting || undefined} inert={!accessibleLeft || undefined} aria-hidden={!accessibleLeft}>
        {/* Keep hidden filters live; an exit-only copy must not retain stale local state on return. */}
        {left == null && leftPresence.exiting ? <React.Fragment key="filter-exit">{leftPresence.children}</React.Fragment> : left}
      </aside>
    </WorkspacePanelContext.Provider>
    {React.isValidElement(children) ? React.cloneElement(children as React.ReactElement<{ inert?: boolean; 'aria-hidden'?: boolean }>, { inert: expanded || undefined, 'aria-hidden': expanded || undefined }) : children}
    <WorkspacePanelContext.Provider value={{ compact: columns.compact, mode: kind === 'submarket' ? submarketMode : modes[kind] ?? 'compact', setMode, restore: restoreMode, active: accessibleRight, backLabel, onBack }}>
      <aside ref={rightRef} tabIndex={-1} className="map-workspace-right" data-open={accessibleRight || undefined}
        data-map-focus-right={!columns.compact || undefined} data-map-focus-bottom={columns.compact || undefined}
        onFocusCapture={() => { panelFocused.current.right = true; }} onBlurCapture={event => blurPanel('right', event)}
        data-exiting={rightPresence.exiting || undefined}
        inert={!accessibleRight || undefined} aria-hidden={!accessibleRight} aria-label="地图业务工作区">
        <div role="separator" aria-label="调整业务工作区宽度" aria-orientation="vertical" tabIndex={0}
          aria-valuemin={range.min} aria-valuemax={Math.max(range.min, maxWidth)} aria-valuenow={Math.round(displayWidth)} className="map-workspace-resize"
          onKeyDown={event => {
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
              event.preventDefault(); resizeTo(displayWidth + (event.key === 'ArrowLeft' ? 20 : -20));
            } else if (event.key === 'Home' || event.key === 'End') {
              event.preventDefault(); resizeTo(event.key === 'Home' ? range.min : maxWidth);
            }
          }}
          onPointerDown={event => { dragRef.current = { start: event.clientX, width: displayWidth }; setDragging(true); event.currentTarget.setPointerCapture(event.pointerId); }}
          onPointerMove={event => { if (dragRef.current) resizeTo(dragRef.current.width + dragRef.current.start - event.clientX); }}
          onPointerUp={finishDrag} onPointerCancel={finishDrag} onLostPointerCapture={finishDrag} />
        {rightPresence.children}
      </aside>
    </WorkspacePanelContext.Provider>
    {!focus && !expanded && (desired.leftCollapsed || (columns.compact && leftOpen && rightOpen)) ? <button type="button" className="workspace-restore-filter" onClick={() => setLeftPriority(current => !current)}>{leftPriority ? '返回业务工作区' : '恢复筛选'}</button> : null}
  </div>;
}
