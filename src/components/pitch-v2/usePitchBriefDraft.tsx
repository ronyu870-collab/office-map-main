'use client';

import { useEffect, useRef, useState } from 'react';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { draftOriginal, sourceMetadata, validDraftSource, useFileFormDraft, downloadOriginal, type DraftSource, type DraftOriginal } from '@/src/hooks/useFileFormDraft';
import { useCloudDraft, useDraftOwner } from '@/src/hooks/useCloudDraft';
import { draftStore } from '@/src/lib/drafts/localStore';
import { online } from '@/src/lib/drafts/lifecycle';
import type { DraftDocument } from '@/src/lib/drafts/types';
import { draftIdentity } from '@/src/lib/drafts/identity';
import { recoverDraftAttachment } from '@/src/lib/drafts/attachments';
import { formDraft } from '@/src/lib/drafts/registry';
import { containsSensitiveText } from '@/src/lib/drafts/security';
import type { PitchDraftContent } from '@/src/lib/pitch-v2/draft-store';
import { pitchInterviewAnswerSchema } from '@/src/lib/pitch-v2/interview-contract';
import type { OriginalAttachment } from './BriefAttachments';

type Options = {
  draft: PitchDraftContent; enabled: boolean; organizationId?: string;
  change: (patch: Partial<PitchDraftContent>) => void;
  edit: (patch: Partial<PitchDraftContent>) => void;
};

function download(file: File) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
}

// The editable form can contain stale attachment metadata. Only the server's
// completed-file list can make the corresponding local original evictable.
function confirmedOriginal(document: DraftDocument | null, slot: string) {
  if (!document || document.status !== 'active' || document.conflict_count) return false;
  const sources = (document.data.form as { originals?: unknown } | undefined)?.originals;
  return Array.isArray(sources) && sources.some(source => {
    if (!validDraftSource(source, document.owner_id, document.id) || source.slot !== slot) return false;
    const file = source.attachment;
    return !!file && document.files.some(row => row.file_id === file.file_id && row.object_path === file.object_path
      && row.name === file.name && row.size === file.size && row.media_type === file.media_type);
  });
}

export function usePitchBriefDraft({ draft, organizationId, enabled, edit, change }: Options) {
  const [touched, setTouched] = useState('');
  const [warning, setWarning] = useState('');
  const [retry, setRetry] = useState(0);
  const [missing, setMissing] = useState('');
  const writes = useRef(new Map<string, Promise<File | undefined>>());
  const owner = useDraftOwner(true);
  const key = formDraft('pitchEditor', draft.id);
  const active = enabled || touched === draft.id;
  const parentId = draft.originalSourceId;
  const origin = useCloudDraft({
    ...formDraft('pitchEditor', parentId ?? draft.id), organizationId,
    enabled: !!(active && organizationId && parentId && parentId !== draft.id),
  });
  // Enterprise source citations, prepared model requests and output stay in
  // the source-checked Pitch store. Only user-authored intake travels here.
  const sourced = !!(draft.handoff || draft.aiEvidence || draft.projectId || draft.pinnedBuildingIds?.length);
  const fields = {
    prompt: sourced ? null : draft.prompt,
    audience: draft.audience ?? '', emphasis: draft.emphasis ?? '',
    answers: draft.interview?.answers ?? [],
  };
  const protection = useFileFormDraft({
    form: key, organizationId, explicitDirty: true,
    enabled: active && !!organizationId, dirty: touched === draft.id,
    value: fields, matchLoaded: true,
    onRecover: (value, sources) => {
      const answers = pitchInterviewAnswerSchema.array().max(8).parse(value.answers ?? []);
      if (sources.length > 6) throw new Error('原件数量超过限制。');
      if ((value.audience != null && typeof value.audience !== 'string')
        || (value.emphasis != null && typeof value.emphasis !== 'string')) throw new Error('草稿中的说明不完整。');
      const next = { audience: value.audience || undefined, emphasis: value.emphasis || undefined,
        ...(!sourced && typeof value.prompt === 'string' && value.prompt !== draft.prompt ? { prompt: value.prompt } : {}) };
      if (next.prompt !== undefined || next.audience !== draft.audience || next.emphasis !== draft.emphasis) change(next);
      const interview = draft.interview;
      edit({
        ...(interview && answers.length ? { interview: { ...interview, answers, prepared: undefined } } : {}),
        originalSourceId: undefined, originalIds: sources.map(item => item.slot),
        pendingOriginalIds: sources.filter(item => !confirmedOriginal(cloud.cloud, item.slot)).map(item => item.slot),
      });
    },
  });
  const { items, setItems, cloud } = protection;
  // On a copied or re-opened proposal, use only the matching file slots.
  // The source document's intake, prepared answers and title are never copied.
  const recorded = (cloud.data.form as { originals?: DraftSource[] } | undefined)?.originals;
  const parent = (origin.data.form as { originals?: DraftSource[] } | undefined)?.originals;
  const destination = cloud.identity;
  const source = origin.identity;
  const parentCloud = origin.cloud?.id;
  // An empty first disk read can finish before a valid cloud receipt. Do
  // not re-register a provisional file as a new upload while that read runs.
  // This only gates background recovery. The editor and generation are live.
  const sourceReady = origin.ready && !!(origin.cloud || origin.checkedEmpty || origin.phase !== 'idle' || !online());
  const ownReady = cloud.ready && !!(cloud.cloud || cloud.checkedEmpty || cloud.phase !== 'idle' || !online());
  const ownCloud = cloud.cloud?.id;
  const ids = draft.originalIds;
  const attachments = draft.attachments;
  const id = draft.id;
  useEffect(() => {
    if (!destination || !ownReady || !ids?.length || (parentId && !sourceReady)) return;
    const absent = ids.filter(slot => !items.some(item => item.slot === slot));
    if (!absent.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    const load = async () => {
      const additions: DraftOriginal[] = [];
      const moved = new Map<string, string>();
      for (const slot of absent) {
        const existing = Array.isArray(recorded) && recorded.find(row =>
          validDraftSource(row, destination.owner_id, ownCloud) && row.slot === slot);
        if (existing) { additions.push(sourceMetadata(existing)); continue; }
        // A newly created, offline proposal has no verified organization yet.
        // This key only contains local files and is never put on the outbox.
        const provisional = { ...destination, organization_id: 'pitch-unbound' };
        let file = await (writes.current.get(slot) ?? draftStore.original(provisional, slot));
        signal.throwIfAborted();
        if (!file) file = await draftStore.original(source ?? destination, slot);
        // An offline local archive may predate the first verified team.
        // Its provisional binary is still keyed by the original proposal.
        if (!file && parentId && source && source.owner_id === destination.owner_id) {
          file = await draftStore.original({ ...source, organization_id: 'pitch-unbound' }, slot);
        }
        const original = Array.isArray(parent) && parent.find(row =>
          validDraftSource(row, source?.owner_id, parentCloud) && row.slot === slot);
        if (!file && original && source && parentCloud) {
          const attachment = original.attachment ?? await recoverDraftAttachment(source,
            { name: original.name, media_type: original.media_type, size: original.size },
            { prepare: original.slot, complete: original.completion }, signal);
          file = await downloadOriginal(source, parentCloud, { ...original, attachment }, signal);
        }
        signal.throwIfAborted();
        if (!file) throw new Error('未能找回原件');
        const next = draftOriginal(file, parentId ? undefined : slot);
        await draftStore.original(destination, next.slot, next.file);
        moved.set(slot, next.slot);
        additions.push(next);
      }
      signal.throwIfAborted();
      setMissing('');
      setItems(before => [...before, ...additions.filter(next => !before.some(row => row.slot === next.slot))]);
      if (moved.size) {
        const originalIds = ids.map(slot => moved.get(slot) ?? slot);
        setTouched(id);
        edit({ originalSourceId: undefined, originalIds, pendingOriginalIds: originalIds,
          ...(parentId && { attachments: attachments?.map(item => ({ ...item, id: moved.get(item.id) ?? item.id })) }) });
      }
    };
    void load().catch(() => { if (!signal.aborted) setMissing(id); });
    return () => controller.abort();
  }, [id, parentId, items, ids, attachments, destination, ownReady, ownCloud, source, sourceReady, parentCloud, parent, recorded, edit, retry, setItems]);

  // Mark the cache evictable only after the server document itself contains
  // the completion receipt, not when a storage upload merely resolves.
  useEffect(() => {
    if (!draft.pendingOriginalIds?.length || !cloud.cloud || cloud.pending || cloud.cloud.conflict_count) return;
    const pending = draft.pendingOriginalIds.filter(id => !confirmedOriginal(cloud.cloud, id));
    if (pending.length !== draft.pendingOriginalIds.length) edit({ pendingOriginalIds: pending });
  }, [cloud.cloud, cloud.pending, draft.pendingOriginalIds, edit]);

  const updateOriginals = (all: NonNullable<PitchDraftContent['attachments']>, added: OriginalAttachment[]) => {
    const ids = new Set(all.map(item => item.id));
    const next = items.filter(item => ids.has(item.slot));
    let skipped = false;
    for (const { id, file } of added) {
      const parsed = all.find(item => item.id === id);
      try {
        if (parsed?.text && containsSensitiveText(parsed.text)) throw new Error();
        const original = draftOriginal(file, id);
        if (owner && !organizationId) {
          const offline = draftIdentity(owner, key.module, key.draftId, 'pitch-unbound');
          const write = draftStore.original(offline, id, original.file);
          writes.current.set(id, write);
          void write.catch(() => setWarning('原件未保存，请在原设备重试。'));
        }
        next.push(original);
      } catch { skipped = true; }
    }
    setWarning(skipped ? '未能保护部分原件，请检查文件名和敏感内容。' : '');
    const originalIds = [...new Set([...(draft.originalIds ?? []).filter(id => ids.has(id)), ...next.map(item => item.slot)])];
    const pendingOriginalIds = originalIds.filter(id => !confirmedOriginal(cloud.cloud, id));
    setTouched(draft.id);
    setItems(next);
    edit({ originalIds, pendingOriginalIds });
  };

  const panel = <FormDraftPanel draft={protection}>
    {warning && <span role="alert">{warning}</span>}
    {missing === id && ids?.some(slot => !items.some(item => item.slot === slot)) && <span role="alert">
      暂未找回全部原件，请在原设备完成同步。<button type="button" onClick={() => setRetry(n => n + 1)}>重新查找原件</button>
    </span>}
    {items.map(({ slot, file }) => file && <button key={slot} type="button" onClick={() => download(file)}>
      下载原件 · {file.name}
    </button>)}
  </FormDraftPanel>;
  const waitLocal = async () => {
    await Promise.all((ids ?? []).map(slot => writes.current.get(slot)));
    await protection.waitLocal();
  };
  const local = owner && !organizationId && items.length
    ? <span role="status">{warning || '正在核对团队，原件仅暂存在本机。'}</span> : null;
  return { panel: local ?? panel, updateOriginals, waitLocal, touch: () => setTouched(draft.id) };
}
