'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { parseReadingState, readingHref, type ReadingKind, type ReadingState } from '@/src/lib/research-studio/readingState';

const updated = 'research-reading-changed';
function subscribe(listener: () => void) {
  window.addEventListener('popstate', listener);
  window.addEventListener('hashchange', listener);
  window.addEventListener(updated, listener);
  return () => {
    window.removeEventListener('popstate', listener);
    window.removeEventListener('hashchange', listener);
    window.removeEventListener(updated, listener);
  };
}

const locationKey = () => window.location.search + window.location.hash;
export type ReadingControl = {
  state: ReadingState;
  change: (patch: ReadingState, push?: boolean) => void;
};

export function useReadingState(kind: ReadingKind): ReadingControl {
  const search = useSyncExternalStore(subscribe, locationKey, () => '');
  const state = useMemo(() => parseReadingState(kind, search), [kind, search]);
  const change = useCallback((patch: ReadingState, push = false) => {
    const current = parseReadingState(kind, locationKey());
    if ('chart' in patch) delete current.unit;
    const next = readingHref(kind, { ...current, ...patch });
    if (next === window.location.pathname + locationKey()) return;
    window.history[push ? 'pushState' : 'replaceState'](window.history.state, '', next);
    window.dispatchEvent(new Event(updated));
  }, [kind]);
  return { state, change };
}
