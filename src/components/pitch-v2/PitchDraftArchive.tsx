'use client';

import { useEffect, useState } from 'react';
import { Button, Dialog } from '@/src/components/ui';
import type { createPitchDraftStore } from '@/src/lib/pitch-v2/draft-store';
import { maxCloudDrafts, type ArchivedPitchDraft, type PitchDraftCloud } from '@/src/lib/pitch-v2/draft-cloud';

type Store = ReturnType<typeof createPitchDraftStore>;
type Local = Awaited<ReturnType<Store['listLocalArchives']>>[number];

export function PitchDraftArchive({ store, cloud, close, onRestored }: {
  store: Store; cloud?: PitchDraftCloud; close: () => void; onRestored: (id: string) => Promise<void>;
}) {
  const [local, setLocal] = useState<Local[]>([]);
  const [remote, setRemote] = useState<ArchivedPitchDraft[]>([]);
  const [more, setMore] = useState(false);
  const [page, setPage] = useState({ offset: 0 });
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState('');
  const [organization, setOrganization] = useState<string>();

  useEffect(() => {
    let active = true;
    const read = async () => {
      try {
        const copies = await store.listLocalArchives();
        if (active) setLocal(copies);
        if (!cloud?.archived) return;
        const index = await cloud.archived(page.offset);
        if (!active) return;
        if (store.organization() && index.organizationId !== store.organization()) throw new Error();
        setOrganization(index.organizationId);
        setRemote(previous => [...new Map([...(page.offset ? previous : []), ...index.items]
          .map(row => [row.draft_id, row])).values()]);
        setMore(index.more === true || index.items.length === maxCloudDrafts);
      } catch { if (active) setFailure('暂时无法读取全部归档，请联网后重试。'); }
      finally { if (active) setLoading(false); }
    };
    void read();
    return () => { active = false; };
  }, [store, cloud, page]);

  async function restore(entry: Local | ArchivedPitchDraft) {
    if (busy) return;
    setBusy(true);
    setFailure('');
    try {
      let id: string | undefined;
      if ('draft' in entry) {
        id = (await store.recoverLocalArchive(entry.draft.id, entry.archivedAt))?.id;
      } else if (organization && cloud?.restore) {
        const result = await cloud.restore({ id: entry.draft_id, organizationId: organization,
          revision: entry.revision, operationId: crypto.randomUUID() });
        id = result.id;
      }
      if (!id) throw new Error();
      await onRestored(id);
      close();
    } catch {
      setFailure('恢复结果尚未确认，请重新读取归档和草稿列表。');
    } finally { setBusy(false); }
  }
  const button = (entry: Local | ArchivedPitchDraft) =>
    <Button size="sm" variant="secondary" disabled={busy} onClick={() => void restore(entry)}>
      {'draft' in entry ? '恢复为副本' : '恢复草稿'}
    </Button>;

  return <Dialog open title="已归档草稿" dismissible={!busy} onOpenChange={open => { if (!open) close(); }}>
    <ul className="divide-y divide-slate-200">
      {local.map(row => <li className="flex items-center justify-between gap-3 py-3" key={row.draft.id + row.archivedAt}>
        <span className="min-w-0 break-words">{row.draft.title}
          <small className="block text-slate-500">本机未同步版本 · {new Date(row.archivedAt).toLocaleDateString('zh-CN')}</small></span>
        {button(row)}
      </li>)}
      {remote.map(row => <li className="flex items-center justify-between gap-3 py-3" key={row.draft_id}>
        <span className="min-w-0 break-words">{row.title}
          <small className="block text-slate-500">云端 · {new Date(row.updated_at).toLocaleDateString('zh-CN')}</small></span>
        {button(row)}
      </li>)}
    </ul>
    {loading ? <p role="status">正在读取归档…</p> : failure ? <p role="alert">{failure}</p>
      : !local.length && !remote.length ? <p>还没有归档草稿。</p> : null}
    {!loading && (more || failure) && <Button disabled={busy} onClick={() => {
      setFailure(''); setLoading(true); setPage({ offset: failure ? 0 : page.offset + maxCloudDrafts });
    }}>{failure ? '重新读取' : '加载更多'}</Button>}
  </Dialog>;
}
