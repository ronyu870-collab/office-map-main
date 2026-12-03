'use client';

import {
  createContext, createElement, useCallback, useContext, useMemo, useState, useSyncExternalStore,
  type Dispatch, type ReactNode, type SetStateAction,
} from 'react';

const eventName = 'quarterly-reading-change';
const subscribe = (listener: () => void) => {
  window.addEventListener('popstate', listener);
  window.addEventListener(eventName, listener);
  return () => {
    window.removeEventListener('popstate', listener);
    window.removeEventListener(eventName, listener);
  };
};
export function notifyReadingChange() {
  window.dispatchEvent(new Event(eventName));
}
const emptySearch = () => '';
const noopSubscribe = () => () => {};
const ReadingScope = createContext<{ search: string; setSearch: Dispatch<SetStateAction<string>> } | null>(null);

export function ResearchReadingScope({ children, initialSearch = '' }: { children: ReactNode; initialSearch?: string }) {
  const [search, setSearch] = useState(initialSearch);
  const value = useMemo(() => ({ search, setSearch }), [search]);
  return createElement(ReadingScope.Provider, { value }, children);
}

export function useReadingSearch() {
  const scope = useContext(ReadingScope);
  const urlSearch = useSyncExternalStore(
    scope ? noopSubscribe : subscribe,
    scope ? emptySearch : () => window.location.search,
    emptySearch,
  );
  return scope?.search ?? urlSearch;
}
type Param = string | boolean | null;
export function useReadingParam<T extends Param>(
  key: string,
  fallback: T,
  choices?: readonly string[],
): [T, (next: SetStateAction<T>) => void] {
  const search = useReadingSearch();
  const setLocalSearch = useContext(ReadingScope)?.setSearch;
  const parse = useCallback(
    (value: string | null): T => {
      if (value == null || value.length > 64 || (choices && !choices.includes(value))) return fallback;
      if (typeof fallback === 'boolean')
        return (value === '1' ? true : value === '0' ? false : fallback) as T;
      return value as T;
    },
    [fallback, choices],
  );
  const set = useCallback(
    (next: SetStateAction<T>) => {
      function update(params: URLSearchParams) {
        const value = typeof next === 'function' ? next(parse(params.get(key))) : next;
        const raw = value == null ? null : typeof value === 'boolean' ? (value ? '1' : '0') : String(value);
        if (params.get(key) === raw) return false;
        if (raw === null) params.delete(key);
        else params.set(key, raw);
        return true;
      }
      if (setLocalSearch) {
        setLocalSearch(previous => {
          const params = new URLSearchParams(previous);
          return update(params) ? params.toString() : previous;
        });
        return;
      }
      const url = new URL(window.location.href);
      if (!update(url.searchParams)) return;
      window.history.replaceState(window.history.state, '', url);
      notifyReadingChange();
    },
    [key, parse, setLocalSearch],
  );
  return [parse(new URLSearchParams(search).get(key)), set];
}
