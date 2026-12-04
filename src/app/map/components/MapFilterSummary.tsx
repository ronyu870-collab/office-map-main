'use client';

import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import type { CompareGroup, SidebarFilterState } from '@/src/components/SidebarFilter';
import { formatCompactFilterChipLabel, type ActiveFilterChip } from '../model/mapDomain';
import { MapDisclosure } from './MapDisclosure';

type SummaryEntry = {
  id: string;
  fullLabel: string;
  compactLabel: string;
  actionLabel?: string;
  remove?: () => void;
  marker?: React.ReactNode;
};

type MapFilterSummaryProps = {
  chips: ActiveFilterChip[];
  searchTerm: string;
  compareGroups: CompareGroup[];
  active?: boolean;
  onRemove: (patch: Partial<SidebarFilterState>) => void;
  onClearSearch: () => void;
  onReset: () => void;
  onRestoreFocus?: () => void;
};

function chipContent(entry: SummaryEntry) {
  return <>{entry.marker}<span>{entry.compactLabel}</span>{entry.remove && <span aria-hidden="true">×</span>}</>;
}

export function MapFilterSummary({ chips, searchTerm, compareGroups, active, onRemove, onClearSearch, onReset, onRestoreFocus }: MapFilterSummaryProps) {
  const entries = React.useMemo(() => {
    const items: SummaryEntry[] = [];
    if (searchTerm) {
      const label = `搜索：${searchTerm}`;
      items.push({ id: 'search', fullLabel: label, compactLabel: label, actionLabel: `清除搜索：${searchTerm}`, remove: onClearSearch });
    }
    for (const chip of chips) {
      items.push({ id: chip.id, fullLabel: chip.label, compactLabel: formatCompactFilterChipLabel(chip),
        actionLabel: `移除条件：${chip.label}`, remove: () => onRemove(chip.patch) });
    }
    if (compareGroups.length) {
      const label = `项目对比组 ${compareGroups.length}`;
      items.push({ id: 'comparison', fullLabel: label, compactLabel: label, marker: (
        <span aria-hidden="true" className="map-filter-comparison-dots">
          {compareGroups.map(group => <i key={group.id} style={{ backgroundColor: group.color }} />)}
        </span>
      ) });
    }
    return items;
  }, [chips, searchTerm, compareGroups, onRemove, onClearSearch]);
  const firstLongEntry = entries.findIndex(entry => entry.fullLabel.length > 18);
  const previewLimit = firstLongEntry < 0 ? entries.length : firstLongEntry;
  const fallbackCount = Math.min(2, previewLimit);
  const [visibleCount, setVisibleCount] = React.useState(fallbackCount);
  const row = React.useRef<HTMLDivElement>(null);
  const measurements = React.useRef<HTMLDivElement>(null);
  const focusBeforeResize = React.useRef<HTMLElement | null>(null);
  const pendingRemovalFocus = React.useRef(false);
  const displayedCount = Math.min(previewLimit, visibleCount);
  const overflowLabel = `全部 ${entries.length} 项条件`;

  React.useLayoutEffect(() => {
    const previous = focusBeforeResize.current;
    const focused = document.activeElement;
    if (pendingRemovalFocus.current) {
      if (focused === document.body || !focused?.isConnected) onRestoreFocus?.();
      pendingRemovalFocus.current = false;
    } else if (previous && !previous.isConnected && focused === document.body) {
      row.current?.querySelector<HTMLElement>('summary, .map-filter-clear')?.focus({ preventScroll: true });
    }
    focusBeforeResize.current = null;
  }, [displayedCount, onRestoreFocus]);

  React.useLayoutEffect(() => {
    const slot = row.current;
    const sizing = measurements.current;
    if (!slot || !sizing) return;

    const measure = (fromResize: boolean) => {
      const width = slot.getBoundingClientRect().width;
      let nextCount = fallbackCount;
      if (width > 0) {
        const style = getComputedStyle(slot);
        const gap = parseFloat(style.columnGap) || 0;
        const sizes = Array.from(sizing.children, child => child.getBoundingClientRect().width);
        const [overflowWidth, clearWidth] = sizes.splice(entries.length);
        const allFit = previewLimit === entries.length && sizes.every(size => size <= 180)
          && sizes.reduce((total, size) => total + size + gap, clearWidth) <= width;
        if (allFit) {
          nextCount = entries.length;
        } else {
          let remaining = width - clearWidth - overflowWidth - gap;
          nextCount = 0;
          const limit = style.getPropertyValue('--map-filter-overflow-preview').trim() === '0' ? 0 : previewLimit;
          while (nextCount < limit && sizes[nextCount] <= 180 && sizes[nextCount] + gap <= remaining) {
            remaining -= sizes[nextCount] + gap;
            nextCount++;
          }
        }
      }
      if (nextCount === visibleCount) {
        if (!fromResize && pendingRemovalFocus.current) {
          if (document.activeElement === document.body) onRestoreFocus?.();
          pendingRemovalFocus.current = false;
        }
        return;
      }
      if (fromResize) {
        const focused = document.activeElement;
        const popupId = slot.querySelector('summary')?.getAttribute('aria-controls');
        if (focused instanceof HTMLElement && (slot.contains(focused) || (popupId && document.getElementById(popupId)?.contains(focused)))) {
          focusBeforeResize.current = focused;
        }
      }
      // A removal can leave focus in the disclosure until the measured count unmounts it.
      setVisibleCount(nextCount);
    };
    measure(false);
    const measureResize = () => measure(true);
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measureResize);
      return () => window.removeEventListener('resize', measureResize);
    }
    const observer = new ResizeObserver(measureResize);
    observer.observe(slot);
    observer.observe(sizing);
    return () => observer.disconnect();
  }, [entries, fallbackCount, onRestoreFocus, previewLimit, visibleCount]);

  const removeEntry = (entry: SummaryEntry) => {
    pendingRemovalFocus.current = true;
    entry.remove?.();
  };

  return (
    <div ref={row} className="map-filter-summary" role="group" aria-label="已生效筛选条件">
      <div className="map-filter-measure" aria-hidden="true">
        <div ref={measurements} className="map-filter-measure-row">
          {entries.map(entry => <span key={entry.id} className="map-filter-chip">
            {entry.marker}<span data-filter-measure-text={entry.compactLabel} />{entry.remove && <span data-filter-measure-text="×" />}
          </span>)}
          <span className="map-filter-disclosure-trigger"><span data-filter-measure-text={overflowLabel} /><ChevronDown size={14} /></span>
          <span className="map-filter-clear" data-filter-measure-text="清空" />
        </div>
      </div>
      {entries.slice(0, displayedCount).map(entry => entry.remove ? (
        <button key={entry.id} type="button" className="map-filter-chip" onClick={() => removeEntry(entry)}
          aria-label={entry.actionLabel} title={entry.actionLabel}>{chipContent(entry)}</button>
      ) : <span key={entry.id} className="map-filter-chip">{chipContent(entry)}</span>)}
      {displayedCount < entries.length && (
        <MapDisclosure className="map-filter-disclosure" width={304} active={active} label={overflowLabel}
          heading="生效条件 · 点选移除" dismissLabel="关闭条件列表">
          <div className="workspace-filter-overflow">
            {entries.map(entry => entry.remove ? (
              <button type="button" key={entry.id} onClick={() => removeEntry(entry)} aria-label={entry.actionLabel} title={entry.actionLabel}>
                {entry.fullLabel}<span aria-hidden="true"> ×</span>
              </button>
            ) : <span className="map-filter-overflow-comparison" key={entry.id}>{entry.marker}{entry.fullLabel}</span>)}
          </div>
        </MapDisclosure>
      )}
      <button type="button" onClick={onReset} className="map-filter-clear">清空</button>
    </div>
  );
}
