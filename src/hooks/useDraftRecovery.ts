'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { draftRequest } from '@/src/lib/drafts/api';
import { draftIdentity, draftKey, draftScope, validDraftSummary } from '@/src/lib/drafts/identity';
import type { DraftIdentity, DraftStatus, DraftSummary, DraftVersion } from '@/src/lib/drafts/types';

const PAGE_SIZE = 30;
const validTime = (value: string) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const validVersion = (version: number) => Number.isSafeInteger(version) && version > 0;
const validId = (id: string) => typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
type Page = 'drafts' | 'versions';
type Recovery = {
  key: string; drafts: DraftSummary[]; versions: DraftVersion[];
  moreDrafts?: boolean; moreVersions?: boolean; loadingMore?: Page; pageError?: Page; failed?: boolean;
};

async function listDrafts(identity: DraftIdentity, status: DraftStatus, signal: AbortSignal, last?: DraftSummary) {
  const page = await draftRequest<{ drafts: DraftSummary[] }>('list', {
    ...draftScope(identity), status, limit: PAGE_SIZE + 1, before: last?.updated_at, before_id: last?.id,
  }, { signal });
  const query = { ...draftScope(identity), status };
  if (!Array.isArray(page?.drafts) || !page.drafts.every(row => validDraftSummary(row, query))) {
    throw new Error('DRAFT_INVALID_LIST');
  }
  return { drafts: page.drafts.slice(0, PAGE_SIZE), moreDrafts: page.drafts.length > PAGE_SIZE };
}
async function listVersions(identity: DraftIdentity, signal: AbortSignal, last?: DraftVersion) {
  const page = await draftRequest<{ versions: DraftVersion[] }>('versions', {
    ...identity, limit: PAGE_SIZE + 1, before_version: last?.version,
  }, { signal }).catch(error => { if (error?.status === 404) return { versions: [] }; throw error; });
  if (!Array.isArray(page?.versions) || !page.versions.every(row => row && validVersion(row.version)
      && validTime(row.created_at) && validId(row.actor_id) && ['active', 'submitted', 'discarded', 'archived'].includes(row.status)
      && typeof row.reason === 'string' && !Object.hasOwn(Object.prototype, row.reason)
      && (!last || row.version < last.version))) throw new Error('DRAFT_INVALID_HISTORY');
  return { versions: page.versions.slice(0, PAGE_SIZE), moreVersions: page.versions.length > PAGE_SIZE };
}

/** Fetch only metadata and only while recovery is open. A new object with the same
 * identity must not restart a request or expose results from an earlier account. */
export function useDraftRecovery(identity: DraftIdentity | undefined, open: boolean, status: DraftStatus = 'active', page?: Page) {
  const [result, setResult] = useState<Recovery>();
  const [revision, setRevision] = useState(0);
  const { owner_id, module, organization_id, draft_id } = identity ?? {};
  const scope = useMemo(() => open && owner_id && module && draft_id
    ? draftIdentity(owner_id, module, draft_id, organization_id) : undefined,
  [open, owner_id, module, draft_id, organization_id]);
  const key = scope ? draftKey(scope) + status + ':' + page + ':' + revision : '';
  const active = useRef<AbortController | null>(null);
  const loading = useRef(false);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    if (!scope || !key) return;
    const controller = new AbortController();
    active.current = controller;
    loading.current = false;
    void Promise.all([
      page === 'versions' ? { drafts: [] } : listDrafts(scope, status, controller.signal),
      page === 'drafts' ? { versions: [] } : listVersions(scope, controller.signal),
    ])
      .then(([list, history]) => {
        if (!controller.signal.aborted) setResult({ key, ...list, ...history });
      }).catch(() => {
        if (!controller.signal.aborted) setResult({ key, failed: true, drafts: [], versions: [] });
      });
    return () => { controller.abort(); active.current = null; };
  }, [scope, key, status, page]);
  const current = key && result?.key === key ? result : undefined;
  const next = async (page: Page) => {
    const signal = active.current?.signal;
    if (!scope || !signal || !current || loading.current ||
        !(page === 'drafts' ? current.moreDrafts : current.moreVersions)) return;
    loading.current = true;
    setResult({ ...current, loadingMore: page, pageError: undefined });
    try {
      const chunk = page === 'drafts'
        ? await listDrafts(scope, status, signal, current.drafts.at(-1))
        : await listVersions(scope, signal, current.versions.at(-1));
      if (!signal.aborted) {
        const merged = 'drafts' in chunk ? { ...chunk, drafts: [...current.drafts, ...chunk.drafts] }
          : { ...chunk, versions: [...current.versions, ...chunk.versions] };
        setResult({ ...current, ...merged, loadingMore: undefined, pageError: undefined });
      }
    } catch {
      if (!signal.aborted) setResult({ ...current, loadingMore: undefined, pageError: page });
    } finally { if (!signal.aborted) loading.current = false; }
  };
  return { drafts: current?.drafts ?? [], versions: current?.versions ?? [], failed: current?.failed ?? false,
    loading: !!key && !current, refresh, loadingMore: current?.loadingMore, pageError: current?.pageError,
    loadMoreDrafts: current?.moreDrafts ? () => next('drafts') : undefined,
    loadMoreVersions: current?.moreVersions ? () => next('versions') : undefined };
}
