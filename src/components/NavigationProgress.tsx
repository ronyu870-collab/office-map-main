'use client';

import { useCallback, useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import NProgress from 'nprogress';
import { navigationAnchor } from './ui/navigationIntent';

const FEEDBACK_DELAY_MS = 80;
const MAX_PENDING_MS = 10_000;

NProgress.configure({
  showSpinner: false,
  minimum: 0.1,
  easing: 'ease',
  speed: 300,
  trickleSpeed: 200,
});

function pathKey(pathname: string) {
  return pathname.replace(/\/+$/, '') || '/';
}

export function trackGuardedNavigation(result: Promise<boolean>) {
  window.dispatchEvent(new CustomEvent('navigation-progress-guard', { detail: result }));
}

export function NavigationProgress() {
  const pathname = usePathname();
  const pending = useRef({
    start: null as ReturnType<typeof setTimeout> | null,
    expire: null as ReturnType<typeof setTimeout> | null,
    visible: false,
  });

  const finish = useCallback(() => {
    const state = pending.current;
    if (state.start !== null) clearTimeout(state.start);
    if (state.expire !== null) clearTimeout(state.expire);
    state.start = null;
    state.expire = null;
    if (state.visible) NProgress.done();
    state.visible = false;
  }, []);

  useEffect(() => finish(), [pathname, finish]);

  useEffect(() => {
    const handleClick = (event: MouseEvent) => {
      const destination = navigationAnchor(event)?.url;
      if (!destination) return;
      // Hashes and in-page query changes do not commit a new workspace pathname.
      if (pathKey(destination.pathname) === pathKey(window.location.pathname)) return;

      const state = pending.current;
      if (state.start !== null) clearTimeout(state.start);
      if (state.expire !== null) clearTimeout(state.expire);
      if (!state.visible) {
        state.start = setTimeout(() => {
          state.start = null;
          state.visible = true;
          NProgress.start();
        }, FEEDBACK_DELAY_MS);
      }
      // A cancelled or failed navigation should never leave a perpetual indicator.
      state.expire = setTimeout(finish, MAX_PENDING_MS);
    };

    const handleGuard = (event: Event) => {
      const attempted = pending.current.expire;
      const finishAttempt = () => { if (pending.current.expire === attempted) finish(); };
      void (event as CustomEvent<Promise<boolean>>).detail.then(left => {
        if (!left) finishAttempt();
      }, finishAttempt);
    };

    // Capture ahead of document-level edit guards, regardless of mount order.
    window.addEventListener('click', handleClick, true);
    window.addEventListener('navigation-progress-guard', handleGuard);
    return () => {
      window.removeEventListener('click', handleClick, true);
      window.removeEventListener('navigation-progress-guard', handleGuard);
      finish();
    };
  }, [finish]);

  return null;
}
