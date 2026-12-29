'use client';

import { useEffect, useEffectEvent, useMemo, useRef, useSyncExternalStore } from 'react';
import { draftFormFor, type DraftForm } from '@/src/lib/drafts/registry';
import { readDraftTarget } from '@/src/lib/drafts/resume';
import { useDraftOwner } from './useCloudDraft';

const subscribe = () => () => {};
const hasRequest = () => true;
const server = () => false;

// The navigation starts a fresh document so the destination cannot inherit an
// already-open editor. Keep its initial selection after the handoff is consumed.
export function useDraftTarget() {
  const owner = useDraftOwner(true);
  const requested = useSyncExternalStore(subscribe, hasRequest, server);
  return useMemo(() => {
    const item = requested && readDraftTarget(owner);
    return item ? { ...item, form: draftFormFor(item), parts: item.draft_id.split(':').slice(1) } : null;
  }, [owner, requested]);
}

/** Select only a visible, authorized editor. A parent may need time to load
 * its normal directory before a record is available. Never execute a command. */
export function useDraftEntry(form: DraftForm | readonly DraftForm[], enter: (target: NonNullable<ReturnType<typeof useDraftTarget>>) => boolean) {
  const target = useDraftTarget();
  const handled = useRef<string | null>(null);
  const select = useEffectEvent(enter);
  useEffect(() => {
    if (!target?.form || (typeof form === 'string' ? target.form !== form : !form.includes(target.form))) return;
    const key = target.owner_id + '/' + target.organization_id + '/' + target.module + '/' + target.draft_id;
    if (handled.current !== key && select(target)) handled.current = key;
  });
}