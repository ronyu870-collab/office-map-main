'use client';

import { useCallback, useSyncExternalStore, type SetStateAction } from 'react';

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
export const useReadingSearch = () =>
  useSyncExternalStore(
    subscribe,
    () => window.location.search,
    () => '',
  );
type Param = string | boolean | null;
export function useReadingParam<T extends Param>(
  key: string,
  fallback: T,
  choices?: readonly string[],
): [T, (next: SetStateAction<T>) => void] {
  const search = useReadingSearch();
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
      const url = new URL(window.location.href);
      const value = typeof next === 'function' ? next(parse(url.searchParams.get(key))) : next;
      const raw = value == null ? null : typeof value === 'boolean' ? (value ? '1' : '0') : String(value);
      if (url.searchParams.get(key) === raw) return;
      if (raw === null) url.searchParams.delete(key);
      else url.searchParams.set(key, raw);
      window.history.replaceState(window.history.state, '', url);
      notifyReadingChange();
    },
    [key, parse],
  );
  return [parse(new URLSearchParams(search).get(key)), set];
}
