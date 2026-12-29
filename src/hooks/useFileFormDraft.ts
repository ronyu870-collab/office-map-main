'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useDraftOwner } from './useCloudDraft';
import { useDraftAttachments } from './useDraftAttachments';
import { useFormDraft } from './useFormDraft';
import { recoverDraftAttachment } from '@/src/lib/drafts/attachments';
import { DraftError } from '@/src/lib/drafts/api';
import { DraftUnavailable } from '@/src/lib/drafts/syncEngine';
import { draftStore } from '@/src/lib/drafts/localStore';
import { draftKey } from '@/src/lib/drafts/identity';
import { online } from '@/src/lib/drafts/lifecycle';
import { validDraftFileName } from '@/src/lib/drafts/security';
import type { DraftFile, DraftIdentity } from '@/src/lib/drafts/types';

const types: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  heic: 'image/heic', heif: 'image/heif', bmp: 'image/bmp',
  pdf: 'application/pdf', md: 'text/markdown', txt: 'text/plain', csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xls: 'application/vnd.ms-excel', doc: 'application/msword', ppt: 'application/vnd.ms-powerpoint',
};

export type DraftSource = Pick<DraftFile, 'name' | 'size' | 'media_type'> & {
  slot: string; completion: string; attachment?: DraftFile;
};
export type DraftOriginal = DraftSource & { file?: File };
export type OriginalProgress = {
  count: number; synced: number; missing: number; failed: number; localOnly: number;
  retry: () => void;
};

export function draftOriginal(file: File, slot: string = crypto.randomUUID()): DraftOriginal {
  if (!(file instanceof File) || !validDraftFileName(file.name) || !file.size) throw new Error('请检查文件名和大小，去掉敏感信息后重试。');
  const media_type = file.type && Object.values(types).includes(file.type) ? file.type
    : types[file.name.split('.').pop()?.toLowerCase() ?? ''] ?? file.type;
  const original = file.type === media_type ? file : new File([file], file.name, { type: media_type, lastModified: file.lastModified });
  return { slot, completion: crypto.randomUUID(), name: file.name, size: file.size, media_type, file: original };
}

export function sourceMetadata({ slot, completion, name, size, media_type, attachment }: DraftOriginal): DraftSource {
  return { slot, completion, name, size, media_type, ...(attachment ? { attachment } : {}) };
}
const localOnly = (item: DraftSource) => item.size > 25 * 1024 * 1024 || !Object.values(types).includes(item.media_type);
const matches = (value: File | undefined, item: Pick<DraftSource, 'name' | 'size' | 'media_type'>) =>
  value instanceof File && value.name === item.name && value.size === item.size && value.type === item.media_type;

const objectId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Metadata in an old form is untrusted. Keep the recovery panel usable and
 * don't count a partial or foreign file receipt as a confirmed original. */
export function validDraftSource(input: unknown, ownerId?: string | null, documentId?: string): input is DraftSource {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  const source = input as DraftSource;
  if (typeof source.name !== 'string' || !validDraftFileName(source.name) || typeof source.media_type !== 'string'
      || !Number.isSafeInteger(source.size) || source.size <= 0
      || typeof source.slot !== 'string' || !objectId.test(source.slot)
      || typeof source.completion !== 'string' || !objectId.test(source.completion)) return false;
  const receipt = source.attachment;
  if (receipt === undefined) return true;
  if (!receipt || localOnly(source) || typeof receipt.file_id !== 'string' || !objectId.test(receipt.file_id)
      || typeof receipt.object_path !== 'string' || !ownerId || source.size !== receipt.size
      || source.media_type !== receipt.media_type || source.name !== receipt.name) return false;
  const id = documentId ?? receipt.object_path.split('/')[1];
  return objectId.test(id) && receipt.object_path === [ownerId, id, receipt.file_id].join('/');
}

export async function downloadOriginal(identity: DraftIdentity, draftId: string, item: DraftSource, signal: AbortSignal) {
  const original = item.attachment;
  const path = [identity.owner_id, draftId, original?.file_id].join('/');
  if (!original || !objectId.test(draftId) || !objectId.test(original.file_id) ||
      !validDraftFileName(item.name) || localOnly(item) || original.object_path !== path || original.size !== item.size ||
      original.name !== item.name || original.media_type !== item.media_type) throw new Error('原件信息不匹配。');
  signal.throwIfAborted();
  const { supabase } = await import('@/src/services/supabaseClient');
  const { error, data } = await supabase.storage.from('workspace-drafts').download(path);
  signal.throwIfAborted();
  if (error || !data || data.size !== item.size) throw new Error('未能读取原件。');
  const received = data.type.split(';', 1)[0].trim().toLowerCase();
  if (received && received !== 'application/octet-stream' && received !== item.media_type)
    throw new Error('原件格式与登记信息不一致，请重新核对。');
  return new File([data], item.name, { type: item.media_type });
}

/** The form carries metadata only. Each binary has its own stable prepare and
 * completion ids, shared by the local queue, cloud retry and response recovery. */
export function useFileFormDraft<T extends object>({ form, enabled = true, organizationId, value, dirty,
  onRecover, matchLoaded, prefilled, paused, initial = [], explicitDirty = false }: Omit<Parameters<typeof useFormDraft<T>>[0], 'value' | 'onRecover'> & {
    explicitDirty?: boolean; initial?: DraftOriginal[]; value: T; onRecover: (value: T, originals: DraftSource[]) => void;
  }) {
  const owner = useDraftOwner(true);
  const scope = [owner, form.module, form.draftId, organizationId].join('/');
  const [saved, setSaved] = useState<{ scope: string; items: DraftOriginal[] }>({ scope, items: initial });
  // Switch the whole editor together. Reusing A's file list after A → B → A
  // would pair it with freshly cleared text/jobs and autosave the wrong form.
  // Returning to a scope must recover files and fields from the same revision.
  if (saved.scope !== scope) setSaved({ scope, items: [] });
  const items = useMemo(() => saved.scope === scope ? saved.items : [], [saved, scope]);
  const currentScope = useRef(scope);
  useLayoutEffect(() => { currentScope.current = scope; }, [scope]);
  const setItems = useCallback((change: DraftOriginal[] | ((before: DraftOriginal[]) => DraftOriginal[])) => {
    if (currentScope.current !== scope) return;
    setSaved(current => ({ scope, items: typeof change === 'function' ? change(current.scope === scope ? current.items : []) : change }));
  }, [scope]);
  const setFiles = (files: File[]) => {
    const available = items.slice();
    setItems(files.map(file => {
      const index = available.findIndex(row => row.file === file);
      return index === -1 ? draftOriginal(file) : available.splice(index, 1)[0];
    }));
  };
  const originals = useMemo(() => items.map(sourceMetadata), [items]);
  const payload = { ...value, originals };
  const draft = useFormDraft({
    form, enabled, organizationId, value: payload, dirty: dirty || (!explicitDirty && items.length > 0), matchLoaded, prefilled, paused,
    onRecover: (recovered) => {
      const records = recovered.originals ?? [];
      if (!Array.isArray(records) || !records.every(row => validDraftSource(row, owner, cloud?.id))
          || new Set(records.map(item => item.slot)).size !== records.length) {
        throw new Error('草稿原件记录不完整，请保留当前内容并在原设备核对。');
      }
      const sources = records.map(sourceMetadata);
      const { originals: ignored, ...fields } = recovered;
      void ignored;
      onRecover(fields as T, sources);
      setItems(sources);
    },
  });
  const { identity, cloud } = draft.cloud;
  const active = cloud?.status === 'active' && !cloud.conflicts.length ? cloud.id : undefined;
  const { upload } = useDraftAttachments(identity);
  const [errors, setErrors] = useState<Set<string>>(() => new Set());
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => { setErrors(new Set()); setAttempt(n => n + 1); }, []);
  const transfers = useRef(new Map<string, Promise<void>>());
  const writes = useRef(new Map<string, Promise<File | undefined>>());
  const guard = useRef<AbortController | null>(null);
  const started = useRef(new Set<string>());

  useEffect(() => {
    if (!identity) return;
    const controller = new AbortController();
    guard.current = controller;
    const jobs = transfers.current, local = writes.current, completed = started.current;
    window.addEventListener('online', retry);
    return () => {
      controller.abort();
      jobs.clear(); local.clear(); completed.clear();
      window.removeEventListener('online', retry);
    };
  }, [identity, retry]);

  useEffect(() => {
    const signal = guard.current?.signal;
    if (!identity || !signal || signal.aborted) return;
    // Only transfer files referenced by the current, accepted form. A visible
    // recovery offer must never upload an unrelated local file to that draft.
    for (const item of items) {
      const acknowledged = (cloud?.data.form as { originals?: DraftSource[] } | undefined)?.originals;
      const registered = active && Array.isArray(acknowledged) && acknowledged.some(row =>
        validDraftSource(row, owner, active) && row.slot === item.slot && row.completion === item.completion);
      const key = draftKey(identity) + ':' + item.slot;
      const taskKey = [key, registered, attempt, item.attachment?.file_id, !!item.file].join(':');
      if (started.current.has(taskKey) || transfers.current.has(key)) continue;
      if (item.file && item.attachment) continue;
      started.current.add(taskKey);
      const patch = (changes: Partial<DraftOriginal>) => {
        if (!signal.aborted) setItems(current => current.map(source => source.slot === item.slot ? { ...source, ...changes } : source));
      };
      const run = async () => {
        const write = writes.current.get(key) ?? draftStore.original(identity, item.slot, item.file);
        writes.current.set(key, write);
        const local = await write.catch(error => {
          // Private browsing may block persistence. A live file can still
          // upload and a confirmed remote original can still be downloaded.
          if (!active || !registered || !online() || localOnly(item)) throw error;
          return item.file;
        });
        signal.throwIfAborted();
        const file = matches(local, item) ? local : undefined;
        if (file && !item.file) patch({ file });
        if (!file && localOnly(item)) throw new Error('请在原设备继续。');
        if (!active || !registered || !online() || localOnly(item)) return;
        const operation = { prepare: item.slot, complete: item.completion };
        const { name, size, media_type } = item;
        const attachment = item.attachment ?? (file ? await upload(file, operation)
          : await recoverDraftAttachment(identity, { name, size, media_type }, operation, signal));
        signal.throwIfAborted();
        if (!item.attachment) patch({ attachment });
        if (!file) {
          const fetched = await downloadOriginal(identity, active, { ...item, attachment }, signal);
          patch({ file: fetched });
          const saving = draftStore.original(identity, item.slot, fetched);
          writes.current.set(key, saving);
          await saving;
        }
      };
      const job = run().then(() => {
        if (signal.aborted) return;
        // A cloud acknowledgement may restart a previously failed local write.
        setErrors(previous => {
          if (!previous.has(item.slot)) return previous;
          const next = new Set(previous);
          next.delete(item.slot);
          return next;
        });
      }).catch(() => {
        if (signal.aborted) return;
        writes.current.delete(key);
        setErrors(previous => new Set(previous).add(item.slot));
      }).finally(() => {
        if (!signal.aborted) {
          transfers.current.delete(key);
          // Local staging may have overlapped the first cloud receipt.
          if (!registered && !localOnly(item)) setItems(current => current.slice());
        }
      });
      transfers.current.set(key, job);
    }
  }, [items, identity, active, cloud, attempt, upload, setItems, owner]);

  const waitLocal = async () => {
    await draft.waitLocal();
    if (!identity) return;
    await Promise.all(items.map(async item => {
      if (!item.file || item.attachment) return;
      const file = await writes.current.get(draftKey(identity) + ':' + item.slot);
      if (!matches(file, item)) throw new Error('原件未保存到本机，请保留页面并重试。');
    }));
  };
  const progress: OriginalProgress = {
    count: items.length,
    synced: items.filter(item => !!item.attachment).length,
    missing: items.filter(item => !item.file).length,
    failed: items.filter(item => errors.has(item.slot)).length,
    localOnly: items.filter(localOnly).length, retry,
  };
  return { ...draft, progress, items, setItems, setFiles, waitLocal,
    files: items.flatMap(item => item.file ? [item.file] : []),
    currentRevision: () => draft.prepare(),
    // A retry may only need to inspect a remote receipt. Missing originals of
    // other jobs must not prevent the user from checking a completed transfer.
    checkpoint: async (next: T) => {
      const recorded = draft.cloud.snapshot?.().data.form as { originals?: DraftSource[] } | undefined;
      return draft.prepare({ ...next, originals: recorded?.originals ?? originals });
    },
    prepare: async (next: T = value) => {
      if (items.some(item => !item.file || !matches(item.file, item))) {
        throw new Error('请先恢复所有原件，或在原设备继续操作。');
      }
      const input = { ...next, originals };
      if (!identity || !items.some(item => !item.attachment && !localOnly(item))) return draft.prepare(input);
      const confirmed = new Map<string, DraftFile>();
      const revision = await draft.prepare(input, async (document, signal) => {
        const verified = await Promise.all(items.map(async item => {
          if (item.attachment || localOnly(item)) return item;
          try {
            const attachment = await upload(item.file!, { prepare: item.slot, complete: item.completion });
            signal.throwIfAborted();
            if (attachment.object_path !== [identity.owner_id, document.id, attachment.file_id].join('/')
                || !matches(item.file, attachment)) throw new Error('DRAFT_INVALID_FILE');
            confirmed.set(item.slot, attachment);
            return { ...item, attachment };
          } catch (error) {
            signal.throwIfAborted();
            const unavailable = error instanceof DraftError ? error.status >= 500 || error.status === 408 || error.status === 429
              : error instanceof TypeError || (error instanceof Error &&
                  ['DRAFT_UPLOAD_FAILED', 'DRAFT_UPLOAD_INCOMPLETE', 'DRAFT_UNAVAILABLE'].includes(error.message));
            if (unavailable) throw new DraftUnavailable('草稿附件暂时无法保存，请保留当前页面。');
            throw error;
          }
        }));
        return { ...next, originals: verified.map(sourceMetadata) };
      });
      if (revision && confirmed.size) setItems(current => current.map(item => {
        const attachment = confirmed.get(item.slot);
        return attachment ? { ...item, attachment } : item;
      }));
      return revision;
    },
    complete: async (revision: Parameters<typeof draft.complete>[0]) => {
      const archived = await draft.completeIfCurrent(revision);
      if (!archived) return false;
      const submitted = new Set(items.map(item => item.slot));
      setItems(current => current.filter(item => !submitted.has(item.slot)));
      return true;
    },
  };
}
