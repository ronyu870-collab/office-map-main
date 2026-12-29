'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { attachmentTransfer } from '@/src/lib/drafts/attachments';
import { draftKey } from '@/src/lib/drafts/identity';
import type { DraftFile, DraftIdentity } from '@/src/lib/drafts/types';

type Transfer = {
  send: ReturnType<typeof attachmentTransfer>;
  running?: Promise<DraftFile>;
};

type UploadScope = {
  key: string;
  controller: AbortController;
  transfers: WeakMap<File, Map<string, Transfer>>;
};

export function useDraftAttachments(identity: DraftIdentity | undefined) {
  const [progress, setProgress] = useState<{ key: string; state: 'uploading' | 'failed' | 'complete' }>();
  const key = identity ? draftKey(identity) : '';
  const current = useRef<UploadScope | null>(null);
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    current.current = { key, controller, transfers: new WeakMap() };
    return () => { controller.abort(); current.current = null; };
  }, [key]);
  const upload = useCallback(async (file: File, operation?: { prepare: string; complete: string }) => {
    const scope = current.current;
    if (!identity || !scope || scope.key !== key) throw new Error('DRAFT_ACCOUNT_CHANGED');
    const { signal } = scope.controller;
    // A File can be attached twice or removed and then added again. Limit
    // single-flight retries to one logical attachment, not its binary object.
    const slot = operation ? [operation.prepare, operation.complete].join('/') : '';
    const slots = scope.transfers.get(file) ?? new Map<string, Transfer>();
    scope.transfers.set(file, slots);
    const transfer = slots.get(slot) ?? { send: attachmentTransfer(identity, file, undefined, undefined, operation) };
    slots.set(slot, transfer);
    if (transfer.running) return transfer.running;
    setProgress({ key, state: 'uploading' });
    try {
      transfer.running = transfer.send(signal);
      const saved = await transfer.running;
      signal.throwIfAborted();
      setProgress({ key, state: 'complete' });
      return saved;
    } catch (error) {
      if (!signal.aborted) setProgress({ key, state: 'failed' });
      throw error;
    } finally { transfer.running = undefined; }
  }, [identity, key]);
  return { upload, state: progress?.key === key ? progress.state : 'idle' };
}
