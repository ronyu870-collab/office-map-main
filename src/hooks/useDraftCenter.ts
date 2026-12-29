'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { draftRequest } from '@/src/lib/drafts/api';
import { draftKey, validDraftSummary } from '@/src/lib/drafts/identity';
import { draftStore } from '@/src/lib/drafts/localStore';
import type { DraftModule } from '@/src/lib/drafts/registry';
import type { DraftSummary, DraftStatus } from '@/src/lib/drafts/types';

type Query = { owner_id: string; module?: DraftModule; status: DraftStatus; conflicts: boolean };
type Page = { key: string; items: DraftSummary[]; next?: DraftSummary; failed?: boolean; loading?: boolean; pageError?: boolean };
const SIZE = 30;

async function load(query: Query, signal: AbortSignal, last?: DraftSummary) {
  const result = await draftRequest<{ drafts: DraftSummary[] }>('center', {
    ...query, limit: SIZE + 1, before: last?.updated_at, before_id: last?.id,
  }, { signal });
  if (!Array.isArray(result?.drafts) || !result.drafts.every(row => validDraftSummary(row, query)
      && (!query.conflicts || row.conflict_count > 0))) throw Error('DRAFT_INVALID_RESULT');
  const items = result.drafts.slice(0, SIZE);
  return { items, next: result.drafts.length > SIZE ? items.at(-1) : undefined };
}

export function useDraftCenter(owner: string, module: DraftModule | '', status: DraftStatus, conflicts: boolean) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<Page>();
  const [local, setLocal] = useState<{ owner: string; items: DraftSummary[] }>();
  const request = useRef<AbortController | null>(null);
  const query = { owner_id: owner, module: module || undefined, status, conflicts };
  const key = JSON.stringify([owner, module, status, conflicts, revision]);
  const refresh = useCallback(() => setRevision(value => value + 1), []);

  useEffect(() => {
    let alive = true;
    void draftStore.pending(owner, false, true).then(pending => Promise.all(pending.map(identity => draftStore.read(identity))))
      .then(records => {
        if (alive) setLocal({ owner, items: records.filter(row => row.identity.owner_id === owner && (row.queue.length || row.oversizedCopies?.length))
          .map(row => ({ ...row.identity, id: row.cloud?.id ?? draftKey(row.identity),
            version: row.cloud?.version ?? 0, conflict_count: row.cloud?.conflict_count ?? 0, status: row.queue.length ? 'active' : row.cloud?.status ?? 'active',
            updated_at: new Date(row.updatedAt).toISOString() })) });
      }).catch(() => { /* Browser storage can be unavailable independently of cloud history. */ });
    return () => { alive = false; };
  }, [owner, revision]);
  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    queueMicrotask(() => {
      if (signal.aborted) return;
      void load({ owner_id: owner, module: module || undefined, status, conflicts }, signal)
        .then(page => { if (!signal.aborted) setResult({ key, ...page }); })
        .catch(() => { if (!signal.aborted) setResult({ key, failed: true, items: [] }); });
    });
    return () => controller.abort();
  }, [owner, module, status, conflicts, key]);

  const current = result?.key === key ? result : undefined;
  const more = async () => {
    const signal = request.current?.signal;
    if (!current?.next || current.loading || !signal || signal.aborted) return;
    setResult({ ...current, loading: true, pageError: false });
    try {
      const page = await load(query, signal, current.next);
      if (!signal.aborted) setResult({ key, items: [...current.items, ...page.items], next: page.next });
    } catch {
      if (!signal.aborted) setResult({ ...current, loading: false, pageError: true });
    }
  };
  const pending = local?.owner === owner ? local.items.filter(row =>
    row.status === status && (!module || row.module === module) && (!conflicts || row.conflict_count > 0)) : [];
  const rows = new Map((current?.items ?? []).map(row => [draftKey(row), row]));
  for (const item of pending) {
    const remote = rows.get(draftKey(item));
    if (!remote || remote.version <= item.version) rows.set(draftKey(item), item);
  }
  const drafts = [...rows.values()].sort((a,b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
  return { drafts, refresh, failed: current?.failed, loading: !current, loadingMore: current?.loading,
    more: current?.next ? more : undefined, pageError: current?.pageError };
}
