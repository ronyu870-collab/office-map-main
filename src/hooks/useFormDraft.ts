'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { DraftUnavailable } from '@/src/lib/drafts/syncEngine';
import { cleanDraft, containsSensitiveText } from '@/src/lib/drafts/security';
import { consumeDraftTarget } from '@/src/lib/drafts/resume';
import { useCloudDraft } from './useCloudDraft';
import type { DraftData, DraftDocument, DraftResolution } from '@/src/lib/drafts/types';
import type { FormDraft } from '@/src/lib/drafts/registry';
import { changedFields, containsForm, isDraftObject } from '@/src/lib/drafts/form';

function hasSensitiveInput(value: unknown): boolean {
  if (typeof value === 'string') return containsSensitiveText(value);
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value) && value.every(row => row && typeof row.text === 'string')
    && containsSensitiveText(value.map(row => row.text).join(''))) return true;
  return Object.values(value).some(hasSensitiveInput);
}

type Options<T extends object> = {
  form: FormDraft;
  enabled?: boolean;
  organizationId?: string;
  /** Track only edits. Loading a record or changing a filter is never an edit. */
  value?: T;
  dirty?: boolean;
  /** A prefilled template may start a draft only after the server confirms an empty slot. */
  prefilled?: boolean;
  /** Suspend observation while a multi-step submission reconciles server IDs. */
  paused?: boolean;
  /** A legacy editor may already have hydrated the exact same document. */
  matchLoaded?: boolean;
  onRecover: (value: T) => void;
};
// Per mounted editor, distinct from the durable queue. Late callbacks only
// update the cursor they started with, including after an account/key switch.
type EditorView = { accepted: boolean; busy: boolean; dismissed: boolean; issue: string };
type SubmissionBatch = { attempts: symbol[]; completed?: boolean };
type ConfirmOriginals<T> = (confirmed: DraftDocument, signal: AbortSignal) => Promise<T>;
class Cursor {
  readonly writer = Symbol();
  constructor(readonly identity: ReturnType<typeof useCloudDraft>['identity']) {}
  private listeners = new Set<() => void>();
  private view: EditorView = { accepted: false, busy: false, dismissed: false, issue: '' };
  previous?: DraftData;
  seenVersion?: number;
  touched = false;
  mounted = false;
  private detached?: { previous?: DraftData; attempt: symbol };
  private superseded = 0;
  mount() {
    this.mounted = true;
    return () => { this.mounted = false; };
  }
  beginPrepare() {
    if (this.detached) this.superseded++;
    this.detached = undefined;
  }
  rememberDetached(batch: SubmissionBatch) {
    const attempt = Symbol();
    batch.attempts.push(attempt);
    this.detached = { attempt, previous: this.previous };
  }
  takeDetached(batch: SubmissionBatch) {
    const attempt = batch.attempts.shift();
    const alreadyCompleted = batch.completed;
    if (attempt) batch.completed = true;
    // An imperatively refreshed controller has no bound attempt. Consume
    // superseded replies first, without touching the latest input.
    if ((!attempt || attempt !== this.detached?.attempt) && this.superseded) {
      this.superseded--;
      return false;
    }
    if (!this.mounted || !this.detached || this.previous !== this.detached.previous) return false;
    // Each render binds its own submit/complete callbacks. A response from
    // the old handler cannot consume the new handler's null draft receipt.
    if (attempt ? attempt !== this.detached.attempt : alreadyCompleted) return false;
    this.detached = undefined;
    this.superseded = 0;
    batch.completed = true;
    return true;
  }
  archived = false;
  failed?: DraftData;
  sensitive = false;
  markSensitive(value: boolean) {
    this.sensitive = value;
    this.show({ issue: value ? '输入中可能含有密码、验证码或密钥。本次输入未保存，请移除后继续。' : '' });
  }
  snapshot = () => this.view;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  show(change: Partial<EditorView>) {
    if (Object.entries(change).every(([key, value]) => this.view[key as keyof EditorView] === value)) return;
    this.view = { ...this.view, ...change };
    this.listeners.forEach(notify => notify());
  }
  observe(document?: DraftDocument | null) {
    if (document && this.touched && this.previous && document.version !== this.seenVersion &&
      containsForm(document.data, this.previous)) this.seenVersion = document.version;
  }
  accept(data: DraftData, version: number | undefined) {
    this.previous = data;
    this.seenVersion = version;
    this.touched = true;
    this.archived = false;
    this.show({ accepted: true });
  }
  saved(data: DraftData) {
    if (this.previous !== data) return;
    this.failed = undefined;
    if (!this.sensitive) this.show({ issue: '' });
  }
  fail(data: DraftData) {
    if (this.previous !== data) return;
    this.failed = data;
    this.show({ issue: '本次修改尚未保存，请保留当前页面并重试。' });
  }
  retry() {
    const failed = this.failed;
    this.failed = undefined;
    this.previous = undefined;
    return failed;
  }
  reset(archived: boolean) {
    this.touched = false;
    this.archived = archived;
    this.failed = undefined;
    if (!archived) this.previous = undefined;
  }
}

export function useFormDraft<T extends object>({ form, enabled = true, organizationId, value, dirty, prefilled = false, paused = false, matchLoaded, onRecover }: Options<T>) {
  const cloud = useCloudDraft({ ...form, enabled, organizationId });
  const { identity, update, snapshot, local, sync, finish, restore, resolve, refresh, assertSubmittable, ownsPendingBase } = cloud;
  const cursor = useMemo(() => new Cursor(identity), [identity]);
  useLayoutEffect(() => cursor.mount(), [cursor]);
  const { accepted, dismissed, busy, issue } = useSyncExternalStore(cursor.subscribe, cursor.snapshot, cursor.snapshot);

  const capture = useCallback((next: T) => {
    if (!update || !snapshot) return Promise.resolve();
    const data = next as DraftData;
    if (cursor.failed && !Object.keys(changedFields(cursor.failed, data)).length) return Promise.resolve();
    const state = snapshot();
    const first = !cursor.touched;
    const restart = first && state.phase === 'archived';
    // The synchronization engine can already see a newer document from a
    // second tab. Only advance the editor's base if it actually displayed it.
    cursor.observe(state.cloud);
    const base = first ? (restart ? state.cloud?.version : 0) : cursor.seenVersion;
    const patch = changedFields(cursor.failed || restart ? {} : cursor.previous ?? {}, data);
    // A whole long field must not be replaced by a redaction marker. Leave the
    // last safe version intact until the editor removes the sensitive fragment.
    if (hasSensitiveInput(patch)) {
      cursor.markSensitive(true);
      return Promise.resolve();
    }
    if (cursor.sensitive) cursor.markSensitive(false);
    if (!Object.keys(patch).length) return Promise.resolve();
    cursor.accept(data, base);
    const fail = () => cursor.fail(data);
    try {
      // If the user typed before choosing recovery, compare to version zero.
      // Existing values then become explicit conflicts, never blind overwrites.
      return update({ form: patch }, { restart, begin: first && !state.cloud, expectedVersion: cursor.seenVersion, writer:cursor.writer })
        .then(() => cursor.saved(data))
        .catch(fail);
    } catch { fail(); return Promise.resolve(); }
  }, [cursor, snapshot, update]);

  useEffect(() => { cursor.observe(cloud.cloud); }, [cloud.cloud, cursor]);

  const editing = dirty || (prefilled && (cloud.checkedEmpty || cloud.phase === 'archived'));
  const loaded = useMemo(() => !!(matchLoaded && value && cloud.cloud?.status === 'active'
    && !cloud.pending && containsForm(cloud.data, value as DraftData)), [matchLoaded, value, cloud.cloud, cloud.pending, cloud.data]);
  useEffect(() => {
    if (!identity || !value || busy || paused) return;
    if (!cursor.touched && loaded) {
      cursor.accept(value as DraftData, cloud.cloud?.version);
      return;
    }
    if (cursor.archived) {
      if (!editing) cursor.reset(false);
      if (!editing || !Object.keys(changedFields(cursor.previous ?? {}, value as DraftData)).length) return;
    }
    if (editing || cursor.touched || cursor.sensitive) void capture(value);
  }, [identity, cursor, value, editing, busy, paused, capture, loaded, cloud.cloud?.version]);

  const recover = (data = snapshot?.().data) => {
    if (!data || !isDraftObject(data.form)) throw new Error('无法读取草稿。');
    onRecover(data.form as T);
    cursor.markSensitive(false);
    cursor.accept(data.form, snapshot?.().cloud?.version ?? 0);
    cursor.saved(data.form);
  };
  const hasContent = isDraftObject(cloud.data.form) && (cloud.cloud?.status === 'active' || !!cloud.pending);
  const offered = !!hasContent && !loaded && !accepted;
  useEffect(() => {
    if (!identity || paused || busy || cloud.cloud?.conflict_count || !cloud.ready) return;
    if (loaded) {
      consumeDraftTarget(identity, cloud.cloud?.version);
      return;
    }
    if (!offered || dirty || !consumeDraftTarget(identity, cloud.cloud?.version)) return;
    try { recover(); }
    catch { cursor.show({ dismissed: false, issue: '无法直接载入，请核对草稿与当前版本。' }); }
  });
  const waitLocal = useCallback(async () => {
    await local?.();
    if (cursor.failed || cursor.sensitive) throw new Error(cursor.snapshot().issue);
  }, [cursor, local]);
  const prepare = useCallback(async (batch: SubmissionBatch, next?: T, confirmOriginals?: ConfirmOriginals<T>) => {
    if (!cursor.mounted) throw new Error('当前编辑已切换，请核对后重新提交。');
    if (!sync || !snapshot) return null;
    cursor.beginPrepare();
    assertSubmittable?.();
    if (!cursor.touched && isDraftObject(snapshot().data.form) && snapshot().cloud?.status === 'active') {
      throw new Error('请先核对已有草稿。');
    }
    // sync() drains work typed while the first save is in flight. Bind the
    // business request to what the user saw when they actually clicked.
    const original = next ?? cursor.previous;
    let expected = original && cleanDraft(original);
    const saving = next && capture(next);
    let document: DraftDocument | null = null;
    let detached = false;
    const ensureCurrent = () => {
      if (!cursor.mounted) throw new Error('当前编辑已切换，请核对后重新提交。');
      assertSubmittable?.();
      if (cursor.failed || cursor.sensitive) throw new Error(cursor.snapshot().issue);
      if (expected && cursor.previous && !containsForm({ form: cursor.previous }, expected)) {
        const text = '提交前内容有更新，已保留最新输入，请核对后再提交。';
        cursor.show({ issue: text });
        throw new Error(text);
      }
    };
    const checkContent = (revision: DraftDocument | null) => {
      ensureCurrent();
      if (cursor.touched && !revision) throw new Error('未确认草稿版本，请重试。');
      if (revision && (!cursor.touched || !cursor.previous || !containsForm(revision.data, cursor.previous)
        || (expected && !containsForm(revision.data, expected)))) {
        const text = '云端已合并其他修改，请重新载入草稿核对后提交。';
        cursor.show({ accepted: false, dismissed: false, issue: text });
        throw new Error(text);
      }
    };
    try {
      // Bound the entire draft preflight. A stalled provider may continue its
      // own queue, but it must never start or repeat the business request.
      document = await withRequestTimeout(800, undefined, async signal => {
        await saving;
        signal.throwIfAborted();
        await waitLocal();
        signal.throwIfAborted();
        const revision = await sync();
        if (!revision || !confirmOriginals) return revision;
        // Metadata and the optional draft file transfer share one budget.
        // A delayed file response cannot start a second save after fallback.
        signal.throwIfAborted();
        checkContent(revision);
        const confirmed = await confirmOriginals(revision, signal);
        signal.throwIfAborted();
        ensureCurrent();
        expected = cleanDraft(confirmed);
        await capture(confirmed);
        signal.throwIfAborted();
        await waitLocal();
        signal.throwIfAborted();
        return sync();
      });
    } catch (error) {
      if (!(error instanceof DraftUnavailable || (error instanceof Error && error.name === 'TimeoutError'))) throw error;
      detached = true;
    }
    ensureCurrent();
    if (detached) {
      const current = snapshot(), latest = current.cloud;
      // The first save may have confirmed the selected workbook before
      // analysis finished. Accept its exact successor only while our own
      // queued edits still materialize the complete, reviewed form.
      const queuedHere = expected && ownsPendingBase?.(cursor.writer, cursor.seenVersion)
        && containsForm(current.data, expected);
      if (latest?.status === 'active' && latest.version !== cursor.seenVersion
          && !queuedHere && (!expected || !containsForm(latest.data, expected))) {
        throw new Error('云端已合并其他修改，请重新载入草稿核对后提交。');
      }
      // No invented draft receipt. The business writer still performs its
      // own authorization, idempotency and base-version checks.
      cursor.rememberDetached(batch);
      return null;
    }
    checkContent(document);
    cursor.observe(document);
    return document;
  }, [assertSubmittable, capture, cursor, ownsPendingBase, snapshot, sync, waitLocal]);

  const complete = useCallback(async (batch: SubmissionBatch, revision: DraftDocument | null, submitted = false) => {
    if (cursor.failed || cursor.sensitive) return false;
    if (!revision) {
      if (!cursor.identity) return cursor.mounted;
      if (!cursor.takeDetached(batch)) return false;
      cursor.reset(true);
      // Retain the unverified recovery copy. A missing receipt cannot authorize
      // an archive of whatever version a peer subsequently created.
      return true;
    }
    if (cursor.previous && !containsForm(revision.data, cursor.previous)) return false;
    const latest = snapshot?.();
    // Unmount clears the live view, not the durable record. finish() still
    // compares the exact stored document, queue and version before archiving.
    if (latest?.pending || (latest?.cloud && (latest.cloud.id !== revision.id || latest.cloud.version !== revision.version))) return false;
    const previous = cursor.previous;
    cursor.reset(true);
    // Give a healthy local commit a short head start. The durable archive
    // intent and its retry continue independently of the business result.
    await withRequestTimeout(120, undefined, async () => {
      if (submitted) await refresh?.();
      else await finish?.(revision);
    }).catch(() => {});
    const after = snapshot?.();
    return cursor.previous === previous && !cursor.sensitive && !cursor.failed && !after?.pending &&
      (!after?.cloud || (after.cloud.id === revision.id &&
        (after.cloud.status !== 'active' || after.cloud.version === revision.version)));
  }, [cursor, finish, refresh, snapshot]);

  const command = async (task: () => Promise<DraftDocument> | undefined) => {
    cursor.show({ busy: true });
    try {
      const result = await task();
      if (!result) throw new Error('无法读取草稿。');
      recover(snapshot?.().data ?? result.data);
    } finally { cursor.show({ busy: false }); }
  };
  // Keep null as the public "no verified draft" result. Keep the matching
  // attempts in the editor's private callback closure, never in the payload.
  const batch: SubmissionBatch = { attempts: [] };
  return {
    cloud, title: form.title, busy, offered, showRecovery: offered && !dismissed, issue,
    retryInput: () => {
      const failed = cursor.failed && cursor.retry();
      if (failed) void capture(failed as T);
      else cursor.show({ dismissed: false });
    },
    capture, recover: () => recover(),
    dismiss: () => cursor.show({ dismissed: true }), reopen: () => cursor.show({ dismissed: false }),
    restore: (version: number) => command(() => restore?.(version)),
    resolve: (id: string, choice: DraftResolution) => command(() => resolve?.(id, choice)),
    waitLocal,
    prepare: (next?: T, confirmOriginals?: ConfirmOriginals<T>) => prepare(batch, next, confirmOriginals),
    completeIfCurrent: (revision: DraftDocument | null, submitted?: boolean) => complete(batch, revision, submitted),
    complete: async (revision: DraftDocument | null, submitted?: boolean) => { await complete(batch, revision, submitted); },
  };
}
export type FormDraftController = Pick<ReturnType<typeof useFormDraft>, 'cloud' | 'title' | 'busy' | 'offered' |
  'showRecovery' | 'issue' | 'retryInput' | 'recover' | 'dismiss' | 'reopen' | 'restore' | 'resolve'>;
