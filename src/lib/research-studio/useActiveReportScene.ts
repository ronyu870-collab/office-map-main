'use client';

import { useEffect, type RefObject } from 'react';

/**
 * Passive scroll-spy hook for Research Studio reports.
 * Updates the active scene indicator as the reader scrolls naturally, with zero scroll hijacking.
 */
export function useActiveReportScene(
  sceneIds: readonly string[],
  onActiveChange: (id: string) => void,
  enabled = true,
  rootRef?: RefObject<HTMLElement | null>,
): void {
  const key = sceneIds.join(',');

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const root = rootRef?.current ?? null;
    const ids = key.split(',').filter(Boolean);
    const elements = ids
      .map(id => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null && (!root || root.contains(el)));
    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      entries => {
        const visible = entries
          .filter(entry => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target?.id) {
          onActiveChange(visible[0].target.id);
        }
      },
      { root, rootMargin: '-18% 0px -58% 0px', threshold: 0.01 },
    );

    elements.forEach(el => observer.observe(el));
    return () => observer.disconnect();
  }, [key, onActiveChange, enabled, rootRef]);
}
