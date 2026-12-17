'use client';

import * as React from 'react';
import { useLanguage } from '@/src/i18n/useLanguage';
import { formatDocumentTitle } from '@/src/lib/pageTitle';

type TitleInput = string | null | undefined | readonly (string | null | undefined)[];

/**
 * Keeps `document.title` synchronized with dynamic client page state
 * (such as active tabs, loaded building/report names, and UI language).
 */
export function useDocumentTitle(
  input: TitleInput,
  options?: { enabled?: boolean },
): void {
  const { t } = useLanguage();
  const enabled = options?.enabled ?? true;
  const serialized = Array.isArray(input) ? JSON.stringify(input) : JSON.stringify([input]);

  React.useEffect(() => {
    if (!enabled || typeof document === 'undefined') return;
    const rawSegments = JSON.parse(serialized) as (string | null | undefined)[];
    const translated = rawSegments.map(segment => (segment ? t(segment) : segment));
    const nextTitle = formatDocumentTitle(...translated);
    if (document.title !== nextTitle) {
      document.title = nextTitle;
    }
  }, [enabled, serialized, t]);
}
