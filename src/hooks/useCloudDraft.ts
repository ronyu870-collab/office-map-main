'use client';

import { useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import { ShareReadOnlyContext } from '@/src/contexts/ShareReadOnlyContext';
import { useAppSession } from '@/src/components/SessionProvider';
import { draftIdentity } from '@/src/lib/drafts/identity';
import type { DraftModule } from '@/src/lib/drafts/registry';
import { observeDraft, EMPTY_DRAFT } from '@/src/lib/drafts/syncEngine';
import { getImpersonationTargetUserId } from '@/src/services/impersonationHeaders';

const empty = () => null;
const noop = () => () => {};
type Options = { enabled: boolean; module: DraftModule; draftId: string; organizationId?: string };

export function useDraftOwner(enabled: boolean) {
  const { session, status } = useAppSession() ?? {};
  // Never open another user's local queue, including during a read-only
  // transition while the last real session may still be in React context.
  const readOnly = useContext(ShareReadOnlyContext);
  const realId = session?.session?.user?.id;
  return enabled && !readOnly && status === 'authenticated' && typeof realId === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(realId) && realId === session?.user?.id
    && !getImpersonationTargetUserId() ? realId : null;
}

/** Mount inside an editor. The caller decides whether the form really permits editing. */
export function useCloudDraft({ enabled, module, draftId, organizationId }: Options) {
  const ownerId = useDraftOwner(enabled);
  const editor = useMemo(() => {
    if (!ownerId || !draftId) return null;
    try { return observeDraft(draftIdentity(ownerId, module, draftId, organizationId)); }
    catch { return null; } // A stale draft key must never take down its host editor.
  }, [ownerId, module, draftId, organizationId]);
  const current = useSyncExternalStore(editor?.subscribe ?? noop, editor?.snapshot ?? empty, empty);
  const engine = current?.engine;
  const state = current?.state ?? EMPTY_DRAFT;

  useEffect(() => {
    if (state.phase !== 'quota' || !ownerId) return;
    void import('@/src/utils/audit').then(({ logAuditEvent }) =>
      logAuditEvent({ action_type: 'DRAFT_QUOTA_EXCEEDED', module, details: {} }, ownerId)).catch(() => {});
  }, [state.phase, ownerId, module]);

  return { ...state, ownsPendingBase: engine?.ownsPendingBase, assertSubmittable: engine?.assertSubmittable, snapshot: engine?.snapshot, sync: engine?.sync, finish: engine?.finish, local: engine?.local, identity: engine?.identity, update: engine?.update, flush: engine?.flush,
    retry: engine?.retry, exportLocal: engine?.exportLocal, exportOversized: engine?.exportOversized, archive: engine?.archive,
    restore: engine?.restore, resolve: engine?.resolve, refresh: engine?.refresh };
}
