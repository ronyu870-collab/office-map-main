'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useDraftAttachments } from './useDraftAttachments';
import type { useCloudDraft } from './useCloudDraft';
import { recoverDraftAttachment } from '@/src/lib/drafts/attachments';
import { draftKey } from '@/src/lib/drafts/identity';
import { draftStore } from '@/src/lib/drafts/localStore';
import type { DraftFile } from '@/src/lib/drafts/types';
import { validDraftFileName } from '@/src/lib/drafts/security';
import { online } from '@/src/lib/drafts/lifecycle';
import { DraftError } from '@/src/lib/drafts/api';
import { isDraftObject } from '@/src/lib/drafts/form';
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { useAppSession } from '@/src/components/SessionProvider';

export type WorkbookSource = { slot: string; completion: string; name: string; size: number; attachment?: DraftFile };
const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function isWorkbookSource(value: unknown): value is WorkbookSource {
  if (!isDraftObject(value) || typeof value.slot !== 'string' || !uuid.test(value.slot)
    || typeof value.completion !== 'string' || !uuid.test(value.completion)
    || typeof value.name !== 'string' || !validDraftFileName(value.name) || !/\.xlsx$/i.test(value.name)
    || typeof value.size !== 'number' || !Number.isSafeInteger(value.size) || value.size < 1 || value.size > 25 * 1024 * 1024) return false;
  const record = value.attachment;
  return record == null || (isDraftObject(record) && typeof record.file_id === 'string' && uuid.test(record.file_id)
    && record.name === value.name && record.size === value.size && record.media_type === xlsx && typeof record.object_path === 'string');
}

/** A session refresh keeps the same scope. Switching either the real account
 * or the effective user must retire open previews and unfinished batches. */
export function useWorkbookAccount(pageActor?: string) {
  const { session } = useAppSession() ?? {};
  // Before the first shared session, key the editor by its existing page
  // owner. A late match must not replace an active file picker. Once bound,
  // losing either identity must retire it, including during a user change.
  // This fallback is for React keys only. useDraftOwner authorizes uploads.
  const [bound, setBound] = useState(!!session);
  if (session && !bound) setBound(true);
  const pending = !session && !bound ? pageActor : undefined;
  return [session?.session?.user?.id ?? pending, session?.user?.id ?? pending] as const;
}

export function confirmWorkbookExit() {
  return window.confirm('本机暂存未完成，关闭后本次修改和原件可能无法恢复。确定关闭？');
}

export function workbookSource(file: File): WorkbookSource {
  if (!validDraftFileName(file.name)) {
    throw new Error('请先修改文件名，限 180 个字符，去掉首尾空格、斜杠、控制字符和敏感信息。');
  }
  if (file.size > 25 * 1024 * 1024 || !file.size || !/\.xlsx$/i.test(file.name)) {
    throw new Error('请选择 25 MB 以内、文件名不含敏感信息的 .xlsx 文件。');
  }
  return { slot: crypto.randomUUID(), completion: crypto.randomUUID(), name: file.name, size: file.size };
}

/** Stage immediately. Start the transfer only after the first cloud revision
 * exists. Reopening an interrupted import retries its original, not the rows. */
export function useDraftWorkbook(cloud: ReturnType<typeof useCloudDraft>, source: WorkbookSource | null, file: File | null,
  onUploaded: (attachment: DraftFile) => void, pageActor?: string) {
  const { identity } = cloud;
  const { upload } = useDraftAttachments(identity);
  const [expired, setExpired] = useState('');
  const [denied, setDenied] = useState('');
  const refused = useRef('');
  const [failed, setFailed] = useState('');
  const [revision, setRevision] = useState(0);
  const [staged, setStaged] = useState<{ key: string; file?: File; revision: number }>();
  const writing = useRef<{ key: string; job: Promise<File | undefined> } | null>(null);
  const completion = source?.completion;
  const key = identity && source ? draftKey(identity) + ':' + source.slot : '';
  const slot = source?.slot;
  const draftId = cloud.cloud?.id;
  const attachment = source?.attachment;
  const mismatch = !!identity && ((!!pageActor && identity.owner_id !== pageActor) || (!!draftId && !!attachment &&
    attachment.object_path !== [identity.owner_id, draftId, attachment.file_id].join('/')));
  const saved = !!attachment && !mismatch;
  const name = source?.name, size = source?.size;
  const active = cloud.cloud?.status === 'active' && !cloud.cloud.conflict_count &&
    cloud.phase !== 'blocked' && cloud.phase !== 'conflict';
  const pending = !!identity && !!slot && !saved;
  const rejected = pending && (mismatch || denied === key);
  const waiting = pending && !rejected && failed !== key && expired !== key;
  // Give a healthy backup a head start. Its actual pending state remains true
  // until the upload succeeds. Never wait for it to authorize reviewed rows.
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setExpired(key), 600);
    return () => clearTimeout(timer);
  }, [waiting, key]);
  // The outer editor is keyed by account and task. The same original may
  // gain a cloud identity after a reviewed batch was sent. Keep that receipt
  // live, but always recheck the latest grant before sending the next batch.
  const scopeKey = pageActor ? JSON.stringify([identity?.owner_id ?? pageActor, slot, completion]) : key || slot;
  const scope = useMemo(() => Symbol(scopeKey), [scopeKey]);
  const live = useRef<{ scope: symbol; check: () => void } | null>(null);
  useLayoutEffect(() => {
    live.current = { scope, check: () => {
      if (mismatch || (key && refused.current === key)) {
        throw new Error('请重新核对当前账号、原件权限与版本。');
      }
      cloud.assertSubmittable?.();
    } };
    return () => { live.current = null; };
  });
  const current = () => live.current?.scope === scope;
  const assertAllowed = () => {
    if (!live.current || live.current.scope !== scope) throw new Error('请重新核对当前账号、原件权限与版本。');
    live.current.check();
  };
  const retry = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    if (!slot || !identity || saved || mismatch) return;
    const controller = new AbortController();
    const original = file && file.type !== xlsx ? new File([file], file.name, { type: xlsx }) : file;
    const job = Promise.resolve().then(() => draftStore.original(identity, slot, original ?? undefined));
    writing.current = { key, job };
    void job.then(value => {
      if (!controller.signal.aborted) setStaged({ key, revision, file: value });
    }).catch(() => {
      if (controller.signal.aborted) return;
      setFailed(key);
      // Storage denial cannot prevent a healthy cloud upload from memory.
      setStaged({ key, revision, file: original ?? undefined });
    });
    window.addEventListener('online', retry);
    return () => { controller.abort(); window.removeEventListener('online', retry); };
  }, [identity, key, slot, file, saved, mismatch, retry, revision]);

  // A cloud revision becoming active must not restage the original. IndexedDB
  // reads and MIME normalization both create a new File and could send twice.
  useEffect(() => {
    if (!identity || saved || mismatch || !active || !slot || staged?.key !== key || staged.revision !== revision || !online()) return;
    const controller = new AbortController();
    const operation = completion ? { prepare: slot, complete: completion } : undefined;
    const transfer = async () => {
      if (staged.file) {
        if (staged.file.name !== name || staged.file.size !== size) throw new Error('原件与当前任务不符');
        return upload(staged.file, operation);
      }
      if (!operation || !name || !size) throw new Error('原件尚未上传');
      return recoverDraftAttachment(identity, { name, size, media_type: xlsx }, operation, controller.signal);
    };
    void transfer().then(value => {
      if (controller.signal.aborted) return;
      if (value.name !== name || value.size !== size || value.media_type !== xlsx || !uuid.test(value.file_id)
          || !draftId || value.object_path !== [identity.owner_id, draftId, value.file_id].join('/')) {
        throw new Error('DRAFT_INVALID_FILE');
      }
      refused.current = '';
      setDenied('');
      setFailed('');
      onUploaded(value);
    }).catch(cause => {
      if (controller.signal.aborted) return;
      if ((cause instanceof DraftError && [401, 403, 409].includes(cause.status))
        || (cause instanceof Error && ['DRAFT_ACCOUNT_CHANGED', 'DRAFT_INVALID_FILE'].includes(cause.message))) {
        refused.current = key;
        setDenied(key);
      }
      setFailed(key);
    });
    return () => controller.abort();
  }, [identity, active, draftId, slot, key, completion, staged, upload, onUploaded, saved, mismatch, revision, name, size]);
  const load = async () => {
    assertAllowed();
    if (!identity || !isWorkbookSource(source)) throw new Error('未找到原始文件。');
    const local = file ?? await withRequestTimeout(800, undefined,
      () => draftStore.original(identity, source.slot)).catch(() => undefined);
    assertAllowed();
    if (local instanceof File && local.name === source.name && local.size === source.size) return local;
    const record = source.attachment;
    const expected = [identity.owner_id, cloud.cloud?.id, record?.file_id].join('/');
    if (!cloud.cloud?.id || !record || record.object_path !== expected) throw new Error('请在最初导入的设备继续上传原件。');
    return withRequestTimeout(20_000, undefined, async signal => {
      const { supabase } = await import('@/src/services/supabaseClient');
      signal.throwIfAborted();
      assertAllowed();
      const result = await supabase.storage.from('workspace-drafts').download(expected);
      signal.throwIfAborted();
      assertAllowed();
      if (!result.data || result.error || result.data.size !== record.size) throw new Error('原件读取失败，请重试。');
      return new File([result.data], record.name, { type: xlsx });
    });
  };
  const waitLocal = (flush?: () => Promise<void>) => withRequestTimeout(1200, undefined, async () => {
    const job = writing.current;
    const [copy] = await Promise.all([pending && file && job?.key === key ? job.job : undefined, flush?.()]);
    if (pending && file && !copy) throw new Error('原件尚未保存到本机');
  });
  const notice = rejected ? '请先核对原件权限与版本。' : pending && !waiting
    ? '原件尚未备份，请保留本机文件。' : '';
  return { load, retry, waitLocal, pending, failed: pending && failed === key, notice, rejected,
    blocked: waiting || rejected, current, assertAllowed };
}
