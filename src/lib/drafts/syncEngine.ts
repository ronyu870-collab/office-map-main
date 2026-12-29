import { draftRequest, DraftError } from './api';
import { materializeDraft, mergeDraft, validateDocument, validateReceipt } from './conflictResolver';
import { coordinateDraft } from './crossTab';
import { draftHealth, storagePhase } from './health';
import { draftKey, draftOperationId } from './identity';
import { bindDraftLifecycle, online } from './lifecycle';
import { draftStore, type DraftStore } from './localStore';
import { acknowledge, claim, enqueue, LEASE_MS, pendingOperation, postpone, readyAt, reconcileOpening, rejectedSize } from './outbox';
import { cleanDraft } from './security';
import type { DraftData, DraftDocument, DraftIdentity, DraftOperation, DraftRecord, DraftRequest,
  DraftResolution, DraftSave, DraftSyncState, DraftWriteResult } from './types';

export const EMPTY_DRAFT: DraftSyncState = { phase: 'idle', data: {}, cloud: null, pending: 0, ready: false };
type Options = { store?: DraftStore; request?: DraftRequest; online?: () => boolean; now?: () => number };
type Listener = () => void;
type Archive = NonNullable<DraftRecord['archive']>;

// Only availability failures may fall back to a business-only submission.
export class DraftUnavailable extends Error {}

type AccountSync = {
  editors: Set<DraftSyncEngine>;
  engines: Map<string, DraftSyncEngine>;
};
const accounts = new WeakMap<DraftStore, Map<string, AccountSync>>();
// An editor can be closed and reopened while its final archive is in flight.
// Share the request only within the original store, identity and document.
const archiveFlights = new WeakMap<DraftStore, Map<string, Promise<void>>>();

function accountFor(store: DraftStore, owner: string): AccountSync {
  let byOwner = accounts.get(store);
  if (!byOwner) accounts.set(store, byOwner = new Map());
  let account = byOwner.get(owner);
  if (!account) byOwner.set(owner, account = { editors: new Set(), engines: new Map() });
  return account;
}

/** Create a subscription, not an engine, during React render. An abandoned
 * render must not leave a registry entry, a storage scan or a listener. */
export function observeDraft(identity: DraftIdentity, options: Options = {}) {
  let current: { engine: DraftSyncEngine; state: DraftSyncState } | null = null;
  return {
    snapshot: () => current,
    subscribe(listener: Listener) {
      const { engine, release } = DraftSyncEngine.acquire(identity, options);
      const publish = () => { current = { engine, state: engine.snapshot() }; listener(); };
      const unsubscribe = engine.subscribe(publish);
      publish();
      return () => { current = null; unsubscribe(); release(); };
    },
  };
}

export class DraftSyncEngine {
  private readonly store: DraftStore;
  private readonly request: DraftRequest;
  private readonly online: () => boolean;
  private readonly now: () => number;
  private readonly tab = draftOperationId();
  private listeners = new Set<Listener>();
  private state = EMPTY_DRAFT;
  private memory: DraftOperation[] = [];
  private record?: DraftRecord;
  private writes = Promise.resolve();
  private inFlight?: Promise<void>;
  private readonly archiveFlights: Map<string, Promise<void>>;
  private unpersistedArchive?: { intent: Archive; cloud: DraftDocument };
  private submissionDenied = false;
  // Editor identity is memory-only. A second editor can share this tab's
  // engine, but it cannot claim the first editor's intermediate receipt.
  private writer?: symbol;
  private ownReceipt?: { writer: symbol; id: string; operation: string; from: number; version: number };
  private timer?: ReturnType<typeof setTimeout>;
  private controller?: AbortController;
  private detach?: () => void;
  private channel?: ReturnType<typeof coordinateDraft>;
  private account?: AccountSync;
  private pendingOnly = false;
  private references = 0;
  private storageFailed = false;
  private blocked = false;
  private changing = false;
  private closing = false;

  static acquire(identity: DraftIdentity, options: Options = {}) {
    const account = accountFor(options.store ?? draftStore, identity.owner_id);
    const engine = account.engines.get(draftKey(identity)) ?? new DraftSyncEngine(identity, options);
    engine.references++;
    void engine.start({ resumeAccount: true });
    let released = false;
    return { engine, release() {
      if (released) return;
      released = true;
      if (--engine.references === 0) engine.leave();
    } };
  }

  constructor(readonly identity: DraftIdentity, private readonly options: Options = {}) {
    this.store = options.store ?? draftStore;
    this.archiveFlights = archiveFlights.get(this.store) ?? new Map();
    archiveFlights.set(this.store, this.archiveFlights);
    this.request = options.request ?? draftRequest;
    this.online = options.online ?? online;
    this.now = options.now ?? Date.now;
  }
  snapshot = () => this.state;
  subscribe = (listener: Listener) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };

  private publish(state: DraftSyncState) {
    if (!this.controller) return;
    this.state = state;
    this.listeners.forEach(listener => listener());
    if (this.pendingOnly && state.ready && !state.pending && !this.record?.archive) {
      // Let the sender notify other tabs first. A newly mounted editor may
      // have promoted this background engine while the receipt was in flight.
      queueMicrotask(() => {
        if (this.pendingOnly && this.state === state && !this.record?.archive) this.stop();
      });
    }
  }
  private adopt(record: DraftRecord) {
    if (!this.controller || draftKey(record.identity) !== draftKey(this.identity)) return;
    // A restore in another tab also unblocks this sender. Keep the queued base version for merging.
    if (this.blocked && this.state.error === 'DRAFT_ARCHIVED' && record.cloud?.status === 'active'
      && record.cloud.version > (this.record?.cloud?.version ?? 0)) this.blocked = false;
    if (record.queue[0]?.oversized) this.blocked = true;
    else if (this.state.error === 'DRAFT_SIZE_LIMIT') this.blocked = false;
    this.record = record;
    const health = draftHealth(record, this.online());
    const archived = record.cloud && record.cloud.status !== 'active' && !record.queue[0]?.restart;
    const pending = record.queue.length + this.memory.length;
    this.publish({
      ...health, ready: true, cloud: record.cloud, oversizedCount: record.oversizedCopies?.length,
      ...(record.archive && !pending ? { phase: 'retrying' as const, savedAt: undefined } : {}),
      pending,
      data: this.memory.reduce((data, change) => mergeDraft(data, change.patch), materializeDraft(record)),
      ...(this.memory.length ? { phase: this.storageFailed ? this.state.phase : 'writing', savedAt: undefined } : {}),
      ...(pending && (archived || this.blocked) && !this.storageFailed
        ? { phase: 'blocked' as const, error: archived ? 'DRAFT_ARCHIVED' : record.queue[0]?.oversized ? 'DRAFT_SIZE_LIMIT' : this.state.error, savedAt: undefined } : {}),
    });
  }
  /** The transport may fail while the user is submitting. Only permit a
   * detached business write when no authoritative conflict or denial is known. */
  assertSubmittable = () => {
    if (!this.controller || this.closing || this.pendingOnly) throw new Error('当前编辑已切换，请核对后重新提交。');
    const queue = this.record?.queue;
    const peer = queue?.[0]?.lease;
    if (this.submissionDenied || this.changing || this.state.cloud?.conflict_count
        || this.state.error === 'DRAFT_ARCHIVED' || (this.record?.command?.until ?? 0) > this.now()
        || (peer && peer.owner !== this.tab && peer.until > this.now())) {
      throw new Error('请先核对当前账号、草稿版本和冲突，再提交。');
    }
  };
  ownsPendingBase = (writer: symbol, seen?: number) => {
    const proof = this.ownReceipt, record = this.record;
    return !!proof && !!record && seen !== undefined && this.writer === writer && proof.writer === writer
      && proof.from <= seen && seen < proof.version && record.receipt?.operation_id === proof.operation
      && record.cloud?.id === proof.id && record.cloud.version === proof.version
      && record.cloud.status === 'active' && !record.cloud.conflict_count && record.queue.length > 0
      && record.queue.every(item => item.tab === this.tab && item.expected_version === proof.version && !item.restart);
  };
  private checkRejection(error: unknown) {
    if (error instanceof DraftError && [401, 403, 409].includes(error.status)) this.submissionDenied = true;
  }
  private storageError(error: unknown) {
    this.storageFailed = true;
    this.publish({ ...this.state, ready: true, phase: storagePhase(error), savedAt: undefined });
  }
  private schedule() {
    clearTimeout(this.timer);
    const entry = this.record?.queue[0];
    if (!entry || !this.controller || !this.online() || this.storageFailed || this.blocked) return;
    if (this.changing || (this.record?.cloud && this.record.cloud.status !== 'active' && !entry.restart)) return;
    const delay = Math.max(0, Math.max(readyAt(entry, false), this.record?.command?.until ?? 0) - this.now());
    this.timer = setTimeout(() => { void this.flush(false); }, Math.min(delay, 2 * LEASE_MS));
  }

  async start({ resumeAccount = false, pendingOnly = false } = {}) {
    this.closing = false;
    if (resumeAccount) {
      const account = this.account = accountFor(this.store, this.identity.owner_id);
      this.pendingOnly = false;
      const first = !account.editors.size;
      account.editors.add(this);
      account.engines.set(draftKey(this.identity), this);
      if (first) queueMicrotask(() => { if (account.editors.size) void this.resumeOthers(account); });
    }
    if (this.controller) return;
    this.pendingOnly = pendingOnly;
    const controller = this.controller = new AbortController();
    const refresh = async () => {
      try {
        const local = await this.store.read(this.identity);
        if (this.controller !== controller) return;
        this.adopt(local);
        this.schedule();
      } catch (error) { this.storageError(error); }
    };
    const resume = () => {
      this.blocked = false;
      if (this.memory.length || this.record?.queue.length || this.record?.archive || this.storageFailed) void this.retry();
      else if (!this.pendingOnly) void this.refresh();
    };
    this.detach = bindDraftLifecycle(resume, () => { void this.flush(true, true); }, () => {
      if (this.record?.queue.length) this.publish({ ...this.state, phase: 'offline', savedAt: undefined });
    });
    this.channel = coordinateDraft(this.identity, () => { void refresh(); });
    await refresh();
    if (this.controller !== controller) return;
    if (this.record?.archive) await this.completeArchive(this.record);
    if (this.record?.queue.length && this.record.cloud && this.record.cloud.status !== 'active' && !this.record.queue[0].restart) {
      await this.refresh();
      if (this.snapshot().cloud?.status === 'active') await this.flush(true);
    } else if (this.record?.queue.length) await this.flush(true);
    else if (!this.pendingOnly && !this.storageFailed) await this.refresh();
  }
  private async resumeOthers(account: AccountSync) {
    try {
      const keys = await this.store.pending(this.identity.owner_id);
      for (const identity of keys) {
        if (!account.editors.size) return;
        const key = draftKey(identity);
        if (identity.owner_id !== this.identity.owner_id || account.engines.has(key)) continue;
        const peer = new DraftSyncEngine(identity, this.options);
        peer.account = account;
        account.engines.set(key, peer);
        await peer.start({ pendingOnly: true });
      }
    } catch { /* An unavailable local store never removes the old account's queue. */ }
  }

  private detachAccount() {
    const account = this.account;
    if (!account) return;
    this.account = undefined;
    const key = draftKey(this.identity);
    if (account.engines.get(key) === this) account.engines.delete(key);
    if (!account.editors.delete(this) || account.editors.size) return;
    accounts.get(this.store)?.delete(this.identity.owner_id);
    // Never keep retrying another draft after the last editor for this account exits.
    for (const peer of account.engines.values()) peer.stop();
  }
  /** Finish only this editor's queued work after unmount. Each send rechecks
   * the original account. An offline or failed attempt remains in IndexedDB. */
  leave() {
    const current = this.controller;
    // The account scan has already happened. Keep this queue in the same
    // scheduler if another editor stays open, including an offline close or
    // a failure of the final flush. A new editor can reclaim the same engine.
    if (current && this.account && this.account.editors.size > 1 &&
        (!this.state.ready || this.state.pending || this.record?.archive)) {
      this.pendingOnly = true;
      this.account.editors.delete(this);
      if (this.state.pending && this.online() && !this.blocked) void this.flush(true, true);
      return;
    }
    if (!current || !this.state.pending || !this.online() || this.blocked) { this.stop(); return; }
    this.closing = true;
    const drain = async () => {
      await this.local();
      while (this.closing && this.controller === current && this.record?.queue.length && !this.blocked) {
        const id = this.record.queue[0].operation_id;
        await this.flush(true, true);
        if (this.record?.queue[0]?.operation_id === id) break;
      }
    };
    void drain().catch(() => {}).finally(() => {
      if (this.closing && this.controller === current) this.stop();
    });
  }
  stop() {
    this.controller?.abort();
    this.controller = undefined;
    clearTimeout(this.timer);
    this.detach?.();
    this.detach = undefined;
    this.channel?.close();
    this.channel = null;
    this.detachAccount();
    this.state = EMPTY_DRAFT;
    this.record = undefined;
  }

  /** Local write starts on the next microtask. Cloud debounce never delays persistence. */
  update = (patch: DraftData, options: { restart?: boolean; begin?: boolean; expectedVersion?: number; writer?: symbol } = {}): Promise<void> => {
    if (!this.controller) return Promise.reject(new DraftError('DRAFT_ACCOUNT_CHANGED', 401));
    if (this.changing) return Promise.reject(new DraftError('DRAFT_OPERATION_IN_PROGRESS', 409));
    const archived = this.state.cloud && this.state.cloud.status !== 'active';
    const restarting = this.record?.queue[0]?.restart || this.memory[0]?.restart;
    if (archived && !restarting && (!options.restart || this.state.pending)) {
      return Promise.reject(new DraftError('DRAFT_ARCHIVED', 409));
    }
    // acknowledge() may have advanced buffered edits after our own receipt.
    // A peer's new document never advances this editor's unseen base.
    const ownTail = this.record?.queue.findLast(entry => entry.tab === this.tab);
    const base = options.expectedVersion === undefined ? this.state.cloud?.version ?? 0
      : Math.max(options.expectedVersion, ownTail?.expected_version ?? 0);
    const change = pendingOperation(patch, this.tab, base, this.now());
    if (archived && !restarting) change.restart = true;
    else if (options.begin && !this.state.cloud) change.begin = true;
    if (!Object.keys(change.patch).length) return Promise.resolve();
    if (!this.state.pending) this.writer = options.writer;
    else if (this.writer !== options.writer) this.writer = undefined;
    this.memory.push(change);
    this.publish({ ...this.state, data: mergeDraft(change.restart ? {} : this.state.data, change.patch),
      phase: this.storageFailed ? this.state.phase : 'writing', pending: this.state.pending + 1, savedAt: undefined });
    return this.persist();
  }
  private persist() {
    // Complete writes captured before unmount against the original identity, never a later one.
    this.writes = this.writes.then(async () => {
      const batch = this.memory.slice();
      if (!batch.length) return;
      try {
        const local = await this.store.mutate(this.identity, (record, preserve) => {
          batch.forEach(item => enqueue(record, item, preserve));
          if (record.queue.length) delete record.archive;
        });
        this.memory.splice(0, batch.length);
        this.storageFailed = false;
        if (!this.controller) return;
        this.adopt(local);
        this.channel?.notify();
        this.schedule();
      } catch (error) { this.storageError(error); }
    });
    return this.writes;
  }

  private async send(immediate: boolean, keepalive: boolean) {
    const current = this.controller;
    if (!current || this.changing) return;
    await this.writes;
    if (this.controller !== current || !this.online() || this.storageFailed || this.blocked || !this.record?.queue.length) return;
    let save: DraftSave | null = null;
    try {
      const claimed = await this.store.mutate(this.identity, record => {
        save = claim(record, this.tab, this.now(), immediate);
      });
      const input = save as DraftSave | null;
      if (!input) { if (this.controller === current) this.adopt(claimed); return; }
      this.record = claimed;
      try {
        if (current.signal.aborted) throw new DraftError('DRAFT_ACCOUNT_CHANGED', 401);
        this.publish({ ...this.state, phase: 'syncing', savedAt: undefined });
        const result = await this.request<DraftWriteResult>(claimed.queue[0].restart ? 'restart' : 'save', input, {
          signal: keepalive ? undefined : current.signal, keepalive,
        });
        const verified = validateReceipt(this.identity, input.operation_id, result);
        // A known conflict must survive a quota error in the very next IDB write.
        if (this.controller === current) this.submissionDenied = !!verified.conflict_count || verified.status !== 'active';
        const originatesHere = claimed.queue[0]?.tab === this.tab && input.expected_version === (claimed.cloud?.version ?? 0);
        const local = await this.store.mutate(this.identity, record => acknowledge(record, input.operation_id, result));
        if (this.controller !== current) return;
        // Prove every version from the editor's base. A replay against a
        // newer server document or any intervening writer breaks the chain.
        const prior = this.ownReceipt;
        const own = originatesHere && !this.submissionDenied
          && result.previous_version === input.expected_version && result.version === input.expected_version + 1
          && result.version === verified.version && local.receipt?.operation_id === input.operation_id;
        this.ownReceipt = own && this.writer ? {
          writer:this.writer, id:verified.id, operation:input.operation_id, version:verified.version,
          from: prior?.writer === this.writer && prior.id === verified.id && prior.version === input.expected_version
            ? prior.from : input.expected_version,
        } : undefined;
        this.adopt(local);
      } catch (error) {
        if (this.controller === current) this.checkRejection(error);
        if (error instanceof DraftError && error.status === 413 && error.message === 'DRAFT_SIZE_LIMIT') {
          const local = await this.store.mutate(this.identity, (record, preserve) =>
            rejectedSize(record, input.operation_id, this.tab, preserve));
          if (this.controller === current) { this.adopt(local); this.channel?.notify(); }
          return;
        }
        const local = await this.store.mutate(this.identity, record => postpone(record, input.operation_id, this.tab, this.now()));
        if (this.controller !== current) return;
        this.blocked = error instanceof DraftError && error.permanent;
        this.adopt(local);
        this.publish({ ...this.state, phase: this.blocked ? 'blocked' : this.online() ? 'retrying' : 'offline',
          error: error instanceof DraftError ? error.message : 'DRAFT_UNAVAILABLE', savedAt: undefined });
        if (error instanceof DraftError && (error.message === 'DRAFT_ARCHIVED' ||
            (error.message === 'DRAFT_VERSION_CHANGED' && claimed.queue[0].restart))) {
          await this.refresh();
          const fresh = await this.store.mutate(this.identity, record => {
            const entry = record.queue[0];
            if (entry?.operation_id !== input.operation_id || entry.lease || !record.cloud) return;
            if (entry.restart && record.cloud.status === 'active' && record.cloud.version > entry.expected_version) {
              // Another editor already started this cycle. Preserve our original
              // base so the normal save produces conflicts for overlapping paths.
              delete entry.restart;
              entry.operation_id = draftOperationId();
              entry.attempts = 0; entry.retryAt = 0;
            } else if (entry.begin && record.cloud.status !== 'active') {
              entry.operation_id = draftOperationId();
              entry.attempts = 0; entry.retryAt = 0;
              reconcileOpening(record);
            }
          });
          if (this.controller !== current) return;
          if (fresh.queue[0]?.operation_id !== input.operation_id) this.blocked = false;
          this.adopt(fresh);
        }
      }
      this.channel?.notify();
    } catch (error) { if (this.controller === current) this.storageError(error); }
  }
  flush = (immediate = true, keepalive = false): Promise<void> => {
    if (this.inFlight) return this.inFlight;
    clearTimeout(this.timer);
    this.inFlight = this.send(immediate, keepalive).finally(() => {
      this.inFlight = undefined;
      this.schedule();
    });
    return this.inFlight;
  }
  retry = async () => {
    this.blocked = false;
    if (this.unpersistedArchive) {
      const { intent, cloud } = this.unpersistedArchive;
      await this.recordArchive(intent, cloud);
      if (this.unpersistedArchive) return;
    }
    if (this.memory.length) await this.persist();
    else if (this.storageFailed) {
      try {
        const pending = this.record?.archive;
        const restored = pending ? await this.store.mutate(this.identity, record => {
          if (this.canArchive(record, pending)) record.archive ??= pending;
        }) : await this.store.read(this.identity);
        this.adopt(restored); this.storageFailed = false;
      }
      catch (error) { this.storageError(error); return; }
    }
    if (this.record?.archive) await this.completeArchive(this.record);
    if (this.record?.queue.length && this.record.cloud && this.record.cloud.status !== 'active' && !this.record.queue[0].restart) {
      await this.refresh();
      if (this.snapshot().cloud?.status === 'active') await this.flush(true);
    } else if (this.record?.queue.length) await this.flush(true);
    else await this.refresh();
  }
  refresh = async () => {
    const current = this.controller;
    if (!current || !this.online() || this.changing || this.memory.length) return;
    // A remote archive must remain recoverable even with unacknowledged edits.
    // The queue's original expected versions are left intact for conflict detection.
    if (this.record?.queue.length && !this.blocked && this.record.cloud?.status === 'active') return;
    try {
      const { draft } = await this.request<{ draft: DraftDocument | null }>('get', { ...this.identity }, { signal: current.signal });
      if (this.controller !== current) return;
      if (draft === null) {
        if (!this.state.pending && !this.state.cloud) this.submissionDenied = false;
        if (!this.state.cloud && !this.state.pending) this.publish({ ...this.state, checkedEmpty: true });
        return;
      }
      const validated = validateDocument(this.identity, draft);
      if (validated.conflict_count) this.submissionDenied = true;
      const local = await this.store.mutate(this.identity, record => {
        if (!record.cloud || validated.version >= record.cloud.version) record.cloud = validated;
        reconcileOpening(record);
      });
      if (this.controller === current) {
        if (!this.state.pending) this.submissionDenied = !!local.cloud?.conflict_count;
        if (validated.status === 'active' && this.state.error === 'DRAFT_ARCHIVED') this.blocked = false;
        this.adopt(local);
        this.schedule();
      }
    } catch (error) {
      if (this.controller === current) this.checkRejection(error);
      if (this.controller === current && !this.state.pending) {
        this.publish({ ...this.state, phase: error instanceof DraftError && error.permanent ? 'blocked' : 'offline',
          savedAt: undefined });
      }
    }
  }

  /** Await disk only when closing. The outbox can finish later even after unmount. */
  local = async () => {
    await this.writes;
    if (this.memory.length || this.storageFailed) throw new DraftUnavailable('本机保存失败，请先导出草稿。');
  };

  /** Drain every captured operation, including changes queued behind an in-flight request.
   * Stop on a held lease, a transport failure or a conflict instead of retrying in a loop. */
  sync = async (): Promise<DraftDocument | null> => {
    await this.local();
    if (!this.record?.queue.length && this.state.cloud?.status === 'active' && this.online()) await this.refresh();
    while (this.record?.queue.length && this.online() && !this.blocked) {
      const first = this.record.queue[0].operation_id;
      const joined = !!this.inFlight;
      await this.flush(true);
      await this.local();
      const head = this.record?.queue[0];
      // An automatic, debounced check may have owned the flight without
      // claiming the newly queued edit. Give this caller one immediate turn,
      // only for an unsent edit in this tab. Never retry a failed transfer.
      if (joined && head?.operation_id === first && head.tab === this.tab
          && !head.attempts && !head.lease && !this.blocked && this.online()) {
        this.assertSubmittable();
        await this.flush(true);
        await this.local();
      }
      if (this.record?.queue[0]?.operation_id === first) break;
    }
    const state = this.snapshot();
    this.assertSubmittable();
    if (!state.ready || state.pending || this.record?.archive ||
        ['blocked', 'offline', 'quota', 'storage-error', 'retrying'].includes(state.phase)) {
      throw new DraftUnavailable('请先同步草稿并处理冲突，再提交。');
    }
    return state.cloud?.status === 'active' ? state.cloud : null;
  };

  private canArchive(record: DraftRecord, intent: Archive) {
    return !this.memory.length && !record.queue.length && !this.changing
      && (record.command?.until ?? 0) <= this.now() && record.cloud?.status === 'active'
      && record.cloud.id === intent.id && record.cloud.version === intent.version
      && !record.cloud.conflicts.length && !record.cloud.conflict_count;
  }

  /** A confirmed business write must never be repeated because its archive reply
   * was lost. Bind the retry to this exact revision, including across unmount. */
  finish = async (document: Pick<DraftDocument, 'id' | 'version'>) => {
    const active = this.archiveFlights.get(this.archiveKey(document.id));
    if (active) return active;
    const intent = { id: document.id, version: document.version, operation_id: draftOperationId() };
    let record: DraftRecord;
    try {
      record = await this.store.mutate(this.identity, local => {
        if (this.canArchive(local, intent)) local.archive ??= intent;
      });
      this.adopt(record);
    } catch (error) {
      // The disk may have filled immediately after business confirmation.
      // Reuse the same operation and flight on storage recovery, manual or online retries.
      if (!this.record || !this.canArchive(this.record, intent)) return;
      record = this.record = { ...this.record, archive: this.record.archive ?? intent };
      this.storageError(error);
    }
    await this.completeArchive(record);
  };

  private archiveKey(id: string) { return draftKey(this.identity) + '/' + id; }

  private completeArchive(record: DraftRecord) {
    const intent = record.archive;
    if (!intent || !this.online()) return;
    const key = this.archiveKey(intent.id);
    const active = this.archiveFlights.get(key);
    if (active) return active.then(async () => {
      const current = this.controller;
      if (!current || !this.record?.archive) return;
      try {
        const latest = await this.store.read(this.identity);
        if (this.controller === current && (latest.archive || latest.cloud?.status !== 'active')) this.adopt(latest);
      } catch (error) { if (current === this.controller) this.storageError(error); }
    });
    const promise = this.sendArchive(record, intent).finally(() => {
      if (this.archiveFlights.get(key) === promise) this.archiveFlights.delete(key);
    });
    this.archiveFlights.set(key, promise);
    return promise;
  }

  private async recordArchive(intent: Archive, cloud?: DraftDocument) {
    const apply = (local: DraftRecord) => {
      if (local.archive?.operation_id === intent.operation_id) delete local.archive;
      if (cloud && (!local.cloud || (local.cloud.id === cloud.id && local.cloud.version <= cloud.version))) {
        local.cloud = cloud;
      }
    };
    try {
      const saved = await this.store.mutate(this.identity, apply);
      if (this.unpersistedArchive?.intent.operation_id === intent.operation_id) this.unpersistedArchive = undefined;
      if (!this.memory.length) this.storageFailed = false;
      this.adopt(saved);
      this.channel?.notify();
    } catch (error) {
      // Remember a verified receipt so a later disk retry never sends the same archive again.
      if (cloud) this.unpersistedArchive = { intent, cloud };
      if (this.record) {
        const latest = { ...this.record };
        apply(latest);
        this.adopt(latest);
      }
      this.storageError(error);
    }
  }

  private async sendArchive(record: DraftRecord, intent: Archive) {
    if (!this.canArchive(record, intent)) return this.recordArchive(intent);
    try {
      const result = await this.request<DraftWriteResult>('archive', {
        ...this.identity, operation_id: intent.operation_id, expected_version: intent.version, discard: false,
      });
      const cloud = validateReceipt(this.identity, intent.operation_id, result);
      if (result.id !== intent.id || result.version !== intent.version + 1 || result.status !== 'archived') return;
      await this.recordArchive(intent, cloud);
    } catch (error) {
      if (error instanceof DraftError && (error.message === 'DRAFT_VERSION_CHANGED' || error.message === 'DRAFT_ARCHIVED')) {
        await this.recordArchive(intent);
        if (!this.pendingOnly) await this.refresh();
      }
      // Any new input is already represented by this.record and memory. Never
      // adopt the stale pre-request snapshot after a transport error.
    }
  }

  private async change(action: 'restore' | 'archive' | 'resolve-conflict', payload: DraftData) {
    const current = this.controller;
    const cloud = this.state.cloud;
    const resume = action === 'restore' && cloud && cloud.status !== 'active';
    if (!current || !cloud || (this.state.pending && !resume) || this.memory.length || this.inFlight
      || this.changing || !this.online()) throw new DraftError('DRAFT_SYNC_REQUIRED', 409);
    const operation_id = draftOperationId();
    const input = { ...this.identity, expected_version: cloud.version, operation_id, ...payload };
    this.changing = true;
    clearTimeout(this.timer);
    let claimed = false;
    try {
      await this.store.mutate(this.identity, local => {
        if (local.cloud?.version !== cloud.version || (local.command?.until ?? 0) > this.now()
          || (local.queue.length && !resume) || (local.queue[0]?.lease?.until ?? 0) > this.now()) {
          throw new DraftError('DRAFT_SYNC_REQUIRED', 409);
        }
        local.command = { id: operation_id, until: this.now() + LEASE_MS };
      });
      claimed = true;
      if (this.controller !== current) throw new DraftError('DRAFT_ACCOUNT_CHANGED', 401);
      const result = await this.request<DraftWriteResult>(action, input, { signal: current.signal });
      const draft = validateReceipt(this.identity, operation_id, result);
      const record = await this.store.mutate(this.identity, local => {
        if (local.command?.id === operation_id) delete local.command;
        if (!local.cloud || draft.version >= local.cloud.version) {
          local.cloud = draft;
          local.receipt = { id: result.id, version: result.version, operation_id, saved_at: result.saved_at, status: result.status };
        }
      });
      claimed = false;
      if (this.controller !== current) throw new DraftError('DRAFT_ACCOUNT_CHANGED', 401);
      this.blocked = false;
      this.submissionDenied = false;
      this.adopt(record);
      return draft;
    } finally {
      this.changing = false;
      if (claimed) {
        try {
          const local = await this.store.mutate(this.identity, record => {
            if (record.command?.id === operation_id) delete record.command;
          });
          if (this.controller === current) this.adopt(local);
        } catch (error) { if (this.controller === current) this.storageError(error); }
      }
      this.channel?.notify();
      this.schedule();
    }
  }
  restore = (version: number) => this.change('restore', { version });
  archive = (discard = false) => this.change('archive', { discard });
  resolve = (conflict: string, choice: DraftResolution) => this.change('resolve-conflict', { conflict_id: conflict, ...choice });
  exportOversized = async () => {
    const current = this.controller;
    const ids = this.record?.oversizedCopies;
    if (!current || !ids?.length) throw new DraftError('DRAFT_ACCOUNT_CHANGED', 401);
    const copies = await this.store.oversized(this.identity, ids);
    if (this.controller !== current || this.closing) throw new DraftError('DRAFT_ACCOUNT_CHANGED', 401);
    return JSON.stringify(cleanDraft({ ...this.identity, copies }), null, 2);
  };
  exportLocal = () => {
    if (!this.controller) throw new DraftError('DRAFT_ACCOUNT_CHANGED', 401);
    return JSON.stringify(cleanDraft({ ...this.identity, version: this.state.cloud?.version ?? 0,
      data: this.state.data, conflicts: this.state.cloud?.conflicts ?? [],
      pending: [...(this.record?.queue ?? []), ...this.memory].map(({ operation_id, expected_version, patch }) =>
        ({ operation_id, expected_version, patch })) }), null, 2);
  }
}
