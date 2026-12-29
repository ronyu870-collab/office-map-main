import type { QuarterlyDraftRow } from './quarterlyDataEntry';

export interface DraftIdentity { userId: string; year: number; quarter: number; tab: string }
export interface DraftPayload { acknowledgedOverrideIds?: Record<string,string>; regular: Record<string, QuarterlyDraftRow>; future: Record<string, QuarterlyDraftRow> }
export interface RemoteDraft { payload: DraftPayload; revision: number; updatedAt: string; year: number; quarter: number; periodConfirmed?: boolean }
export interface DraftTransport {
  read: () => Promise<RemoteDraft | null>;
  save: (payload: DraftPayload, expectedRevision: number) => Promise<{ revision: number; updatedAt: string }>;
}
export interface DraftSnapshot {
  payload: DraftPayload;
  revision: number;
  dirty: boolean;
  loaded: boolean;
  saving: boolean;
  conflict: RemoteDraft | null;
  remoteMissing: boolean;
  historical: RemoteDraft | null;
  error: string | null;
  localError: string | null;
  locallyPersisted: boolean;
  updatedAt: string | null;
  retryCount: number;
  quarantined?: { raw: unknown };
}
interface CachedDraft {
  version: 1;
  identity: DraftIdentity;
  payload: DraftPayload;
  revision: number;
  dirty: boolean;
  updatedAt: string | null;
  cachedAt: number;
}
export type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & Partial<Pick<Storage, 'key' | 'length'>>;
const EMPTY = (): DraftPayload => ({ regular: {}, future: {} });
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const LOCAL_SAVE_FAILED = '浏览器暂存失败，请先保存草稿或导出备份。';
// PostgreSQL jsonb can return object fields in a different order after a lost
// save reply. Compare every nested value without relying on insertion order.
const orderedPayload = (payload: DraftPayload) => JSON.stringify(payload, (_, value: unknown) =>
  isRecord(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
export const payloadEqual = (a: DraftPayload, b: DraftPayload) => orderedPayload(a) === orderedPayload(b);
export const draftCacheKey = (id: DraftIdentity) => `quarterly-draft:v1:${encodeURIComponent(id.userId)}:${id.year}:Q${id.quarter}:${id.tab}`;

export function hasConfirmedDraftPeriod(value: unknown, revision: number, year: number, quarter: number): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const meta = (value as Record<string, unknown>).__quarterly_meta__;
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return false;
  const marker = meta as Record<string, unknown>;
  return marker.version === 2 && marker.year === year && marker.quarter === quarter && marker.revision === revision;
}

export function isCurrentDraft(remote: RemoteDraft, identity: DraftIdentity): boolean {
  // Legacy period labels/timestamps cannot establish what the broker confirmed.
  // Only the v2 server marker tied to this exact period AND revision can do so.
  return remote.year === identity.year && remote.quarter === identity.quarter
    && remote.periodConfirmed === true && Number.isFinite(Date.parse(remote.updatedAt));
}

export class InvalidDraftPayloadError extends Error {
  constructor(readonly raw: unknown) { super('invalid_draft_payload'); }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function validRows(value: unknown): boolean {
  return isRecord(value) && Object.values(value).every((row) => isRecord(row)
    && Object.values(row).every((field) => field == null || typeof field === 'string'
      || (typeof field === 'number' && Number.isFinite(field))));
}
function validAcknowledgements(value: unknown): value is Record<string,string> | undefined {
  return value === undefined || (isRecord(value) && Object.values(value).every(id => typeof id === 'string' && !!id));
}
export function unpackDraft(value: unknown): DraftPayload {
  if (value == null) return EMPTY();
  if (!isRecord(value)) throw new InvalidDraftPayloadError(value);
  const { __futureSupply__, __acknowledgedOverrideIds__: acknowledgedOverrideIds } = value;
  if (!validAcknowledgements(acknowledgedOverrideIds)) throw new InvalidDraftPayloadError(value);
  const regular = Object.fromEntries(Object.entries(value).filter(([key]) => key !== '__futureSupply__' && key !== '__acknowledgedOverrideIds__' && key !== '__quarterly_meta__'));
  // Legacy null future maps represent no future entries; row values never do.
  const future = __futureSupply__ == null ? {} : __futureSupply__;
  if (!validRows(regular) || !validRows(future)) throw new InvalidDraftPayloadError(value);
  return { ...(acknowledgedOverrideIds && { acknowledgedOverrideIds }), regular: regular as DraftPayload['regular'], future: future as DraftPayload['future'] };
}
// Sparse workspace patches use null to mark a removed row or field. Reuse the
// same payload validator as legacy storage before an explicit recovery.
export function recoverQuarterlyPayload(payload: unknown): DraftPayload {
  if (!isRecord(payload) || (!isRecord(payload.regular) && !isRecord(payload.future))) throw new InvalidDraftPayloadError(payload);
  // One side of a sparse document may be absent. Distinguish null deletion
  // markers from malformed arrays, scalar rows and unknown containers.
  const rows = (source: unknown) => {
    if (source == null) return {};
    if (!isRecord(source)) throw new InvalidDraftPayloadError(payload);
    return Object.fromEntries(Object.entries(source).flatMap(([id, row]) => {
      if (row == null) return [];
      if (!isRecord(row)) throw new InvalidDraftPayloadError(payload);
      const fields = Object.entries(row).filter(([, value]) => value != null);
      return fields.length ? [[id, Object.fromEntries(fields)]] : [];
    }));
  };
  const acknowledgements = payload.acknowledgedOverrideIds;
  if (acknowledgements != null && !isRecord(acknowledgements)) throw new InvalidDraftPayloadError(payload);
  return unpackDraft({
    ...rows(payload.regular), __futureSupply__: rows(payload.future),
    __acknowledgedOverrideIds__: acknowledgements == null ? undefined : Object.fromEntries(
      Object.entries(acknowledgements).filter(([, value]) => value != null)),
  });
}

export const packDraft = (payload: DraftPayload) => ({ ...payload.regular, __futureSupply__: payload.future,
  ...(payload.acknowledgedOverrideIds && { __acknowledgedOverrideIds__: payload.acknowledgedOverrideIds }) });

/** One controller per account/quarter/category. No auth tokens are persisted. */
async function draftIO<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('草稿暂时不可用')), 3500);
    })]);
  } finally { clearTimeout(timer); }
}

export class QuarterlyDraftStore {
  private snapshot: DraftSnapshot = { payload: EMPTY(), revision: 0, dirty: false, loaded: false, saving: false, conflict: null, remoteMissing: false, historical: null, error: null, localError: null, locallyPersisted: false, updatedAt: null, retryCount: 0 };
  private listeners = new Set<() => void>();
  private editVersion = 0;
  private loading: Promise<void> | null = null;
  private inFlight: Promise<boolean> | null = null;
  private generation = 0;
  private storage: DraftStorage | null;
  private lastPersisted: string | null = null;
  readonly key: string;

  constructor(readonly identity: DraftIdentity, private transport: DraftTransport, storage: DraftStorage | null) {
    this.key = draftCacheKey(identity);
    this.storage = storage;
    if (!storage) this.snapshot.localError = '此浏览器无法暂存，请先保存草稿再关闭页面。';
    try {
      const raw = storage?.getItem(this.key);
      this.lastPersisted = raw ?? null;
      if (raw) {
        const cached = JSON.parse(raw) as CachedDraft;
        if (cached.version !== 1 || draftCacheKey(cached.identity) !== this.key
          || !isRecord(cached.payload) || (!isRecord(cached.payload.regular) && !isRecord(cached.payload.future))
          || !validAcknowledgements(cached.payload.acknowledgedOverrideIds)
          || !validRows(cached.payload.regular ?? {}) || !validRows(cached.payload.future ?? {})
          || !Number.isSafeInteger(cached.revision) || cached.revision < 0
          || typeof cached.dirty !== 'boolean' || !Number.isFinite(cached.cachedAt)) throw new Error('invalid_cache');
        cached.payload.regular ??= {};
        cached.payload.future ??= {};
        if (typeof cached.updatedAt !== 'string' || !Number.isFinite(Date.parse(cached.updatedAt))) cached.updatedAt = null;
        // Only acknowledged copies expire. Unsynced work never expires silently.
        if (!cached.dirty && Date.now() - cached.cachedAt > 30 * 86400_000) storage?.removeItem(this.key);
        else this.snapshot = { ...this.snapshot, payload: cached.payload, revision: cached.revision, dirty: cached.dirty, locallyPersisted: true, updatedAt: cached.updatedAt };
      }
    } catch {
      this.snapshot.localError = '本机恢复副本读取失败；原始副本未删除，请先导出或检查浏览器存储。';
      this.storage = null;
    }
  }

  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<DraftSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((listener) => listener());
  }
  private quarantine(error: unknown): boolean {
    if (!(error instanceof InvalidDraftPayloadError)) return false;
    this.publish({ loaded: false, saving: false, quarantined: { raw: error.raw }, error: '云端草稿格式异常，原稿已隔离。可继续填写和提交，原稿可在历史记录中导出。' });
    return true;
  }
  private persist() {
    if (!this.storage) return;
    const cached: CachedDraft = { version: 1, identity: this.identity, payload: this.snapshot.payload, revision: this.snapshot.revision, dirty: this.snapshot.dirty, updatedAt: this.snapshot.updatedAt, cachedAt: Date.now() };
    try {
      const previous = this.storage.getItem(this.key);
      // Another browser tab may have unsynced work under the same identity.
      // Archive it before replacing the shared recovery pointer.
      if (previous && previous !== this.lastPersisted && !this.preserveVersion('other-window', JSON.parse(previous))) {
        if (this.snapshot.locallyPersisted) this.publish({ locallyPersisted: false });
        return;
      }
      const serialized = JSON.stringify(cached);
      this.storage.setItem(this.key, serialized);
      this.lastPersisted = serialized;
      const localError = this.snapshot.localError === LOCAL_SAVE_FAILED ? null : this.snapshot.localError;
      if (!this.snapshot.locallyPersisted || localError !== this.snapshot.localError) this.publish({ locallyPersisted: true, localError });
    } catch {
      this.publish({ locallyPersisted: false, localError: LOCAL_SAVE_FAILED });
    }
  }
  private preserveVersion(label: string, value: unknown): boolean {
    if (!this.storage) return false;
    try {
      this.storage.setItem(`${this.key}:recovery:${Date.now()}:${label}:${crypto.randomUUID()}`, JSON.stringify({ identity: this.identity, savedAt: new Date().toISOString(), value }));
      return true;
    } catch {
      this.publish({ localError: '恢复版本保存失败；请先导出本地修改，再处理冲突。' });
      return false;
    }
  }
  edit(kind: 'regular' | 'future', id: string, field: string, value: string, legacyId?: string, displayedDefault = '') {
    const cell = { kind, id, field, value, legacyId };
    if (field !== 'qOwner' && field !== 'qPropMan') return this.editCells([cell]);

    // Only interactive edits capture a baseline. A formal replacement or
    // an older draft without one must never request a master write.
    const rows = this.snapshot.payload[kind];
    const draft = rows[id] ?? (legacyId ? rows[legacyId] : undefined);
    const marker = field === 'qOwner' ? '__ownerBeforeEdit' : '__pmBeforeEdit';
    const initial = String(draft?.[marker] ?? draft?.[field] ?? displayedDefault);
    this.editCells([cell, { kind, id, field: marker, value: value.trim() === initial.trim() ? undefined : initial }]);
  }

  acknowledgeMasterEdits(kind: 'regular' | 'future', rows: Record<string, unknown>[]) {
    // A newer edit made while the receipt was pending must survive.
    const cells = rows.flatMap(row => {
      const id = String(kind === 'regular' ? row.building_id : row.future_supply_id);
      const draft = this.snapshot.payload[kind][id];
      const cleared: string[] = [];
      if (row.owner_edited && draft?.__ownerBeforeEdit != null && (draft.qOwner || null) === row.owner) {
        cleared.push('__ownerBeforeEdit');
      }
      if (row.property_management_edited && draft?.__pmBeforeEdit != null && (draft.qPropMan || null) === row.property_management) {
        cleared.push('__pmBeforeEdit');
      }
      return cleared.map(field => ({ kind, id, field, value: undefined }));
    });
    this.editCells(cells);
    return cells.length > 0;
  }

  editCells(cells: ReadonlyArray<{ kind: 'regular' | 'future'; id: string; field: string; value: QuarterlyDraftRow[string]; legacyId?: string }>) {
    // The quarantined source remains immutable. Current-period cells live in
    // the independent working copy and are never flushed into that source.
    if (!cells.length) return;
    const next = { ...this.snapshot.payload, regular: { ...this.snapshot.payload.regular }, future: { ...this.snapshot.payload.future } };
    for (const { kind, id, field, value, legacyId } of cells) {
      const rows = next[kind];
      rows[id] = { ...(legacyId ? rows[legacyId] : {}), ...rows[id], [field]: value };
      if (value === undefined) delete rows[id][field];
      if (!Object.keys(rows[id]).length) delete rows[id];
      if (legacyId && legacyId !== id) delete rows[legacyId];
    }
    this.editVersion++;
    this.publish({ payload: next, dirty: true, locallyPersisted: false });
    // Persist the entire paste as one edit so reload cannot see a partial range.
    this.persist();
  }
  acknowledgeOverride(kind: 'regular' | 'future', id: string, overrideId: string, replacement?: QuarterlyDraftRow, legacyId?: string) {
    if (this.snapshot.conflict || this.snapshot.remoteMissing || !overrideId) return false;
    const payload = copy(this.snapshot.payload);
    payload.acknowledgedOverrideIds = { ...payload.acknowledgedOverrideIds, [id]: overrideId };
    if (replacement) {
      // An empty working row can take the reviewed formal record without
      // overwriting any input. Never replace existing work without a backup.
      const existing = payload[kind][id] ?? (legacyId ? payload[kind][legacyId] : undefined);
      if (existing && !this.preserveVersion('before-formal-restore', this.snapshot.payload)) return false;
      payload[kind][id] = copy(replacement);
      if (legacyId && legacyId !== id) delete payload[kind][legacyId];
    }
    this.editVersion++;
    this.publish({ payload, dirty:true, locallyPersisted:false });
    this.persist();
    return true;
  }
  replaceFromFormal(payload: DraftPayload) {
    if (this.snapshot.quarantined) return false;
    if ((this.snapshot.dirty || !payloadEqual(this.snapshot.payload, EMPTY()))
      && !this.preserveVersion('before-formal-restore', this.snapshot.payload)) return false;
    this.editVersion++;
    this.publish({ payload: copy(payload), dirty: true, locallyPersisted: false });
    this.persist();
    return true;
  }
  load = (): Promise<void> => {
    if (this.loading) return this.loading;
    const startedAtVersion = this.editVersion;
    const generation = ++this.generation;
    this.loading = (async () => {
      try {
        const remote = await draftIO(this.transport.read());
        if (generation !== this.generation) return;
        if (remote && (!Number.isSafeInteger(remote.revision) || remote.revision < 0 || !Number.isFinite(Date.parse(remote.updatedAt)))) throw new Error('invalid_remote_revision');
        this.publish({ quarantined: undefined });
        const edited = this.snapshot.dirty || this.editVersion !== startedAtVersion;
        if (remote && !isCurrentDraft(remote, this.identity)) {
          const referenceKey = `${this.key}:reference:${remote.year}:Q${remote.quarter}:r${remote.revision}`;
          try {
            if (this.storage && !this.storage.getItem(referenceKey)) this.storage.setItem(referenceKey, JSON.stringify({ identity: this.identity, savedAt: new Date().toISOString(), value: remote }));
          } catch { this.publish({ localError: '原有草稿的本机参考副本保存失败；服务器版本仍会保留，请及时导出。' }); }
          this.publish({ historical: remote });
          // This revision still guards the server's rolling owner/category row.
          if (edited && this.snapshot.revision !== remote.revision) {
            this.publish({ loaded: true, conflict: remote, remoteMissing: remote === null, error: '云端草稿版本已变化；本地修改已保留，请核对后选择版本。' });
            return;
          }
          this.publish({ payload: edited ? this.snapshot.payload : EMPTY(), locallyPersisted: edited && this.snapshot.locallyPersisted, revision: remote.revision, loaded: true, error: null });
        } else if (edited) {
          if (remote && payloadEqual(remote.payload, this.snapshot.payload)) {
            this.publish({ revision: remote.revision, dirty: false, loaded: true, conflict: null, remoteMissing: false, error: null, updatedAt: remote.updatedAt });
          } else if ((remote?.revision ?? 0) !== this.snapshot.revision) {
            this.publish({ loaded: true, conflict: remote, remoteMissing: remote === null, error: '云端草稿版本已变化；本地修改已保留，请核对后选择版本。' });
          } else this.publish({ loaded: true, error: null });
        } else {
          this.publish({ payload: remote?.payload ?? EMPTY(), locallyPersisted: false, revision: remote?.revision ?? 0, loaded: true, conflict: null, remoteMissing: false, error: null, updatedAt: remote?.updatedAt ?? null });
        }
        this.persist();
      } catch (error) {
        if (generation !== this.generation) return;
        if (this.quarantine(error)) return;
        this.publish({ error: '云端草稿读取失败；已保留本页及本机副本，重试读取后才能同步。', retryCount: this.snapshot.retryCount + 1 });
      } finally { if (generation === this.generation) this.loading = null; }
    })();
    return this.loading;
  };
  cancelLoad(): void {
    if (!this.loading) return;
    this.generation += 1;
    this.loading = null;
  }
  flush = (): Promise<boolean> => {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.drain().finally(() => { this.inFlight = null; });
    return this.inFlight;
  };
  private async drain(): Promise<boolean> {
    if (this.snapshot.quarantined) return false;
    if (!this.snapshot.loaded) await this.load();
    if (this.snapshot.quarantined || !this.snapshot.loaded || this.snapshot.conflict || this.snapshot.remoteMissing || (this.snapshot.error && !this.snapshot.dirty)) return false;
    while (this.snapshot.dirty) {
      // A concurrent explicit read may quarantine a malformed remote while a save awaits its receipt.
      if (this.snapshot.quarantined) return false;
      const version = this.editVersion;
      const payload = copy(this.snapshot.payload);
      const expectedRevision = this.snapshot.revision;
      this.publish({ saving: true, error: null });
      try {
        const ack = await draftIO(this.transport.save(payload, expectedRevision));
        if (!Number.isSafeInteger(ack.revision) || ack.revision !== expectedRevision + 1 || !Number.isFinite(Date.parse(ack.updatedAt))) throw new Error('invalid_draft_ack');
        this.publish({ revision: ack.revision, updatedAt: ack.updatedAt, dirty: this.editVersion !== version, retryCount: 0 });
        this.persist();
      } catch (error) {
        // A response may have been lost after commit. Read back before any retry;
        // never replace another writer's payload using a guessed revision.
        try {
          const remote = await draftIO(this.transport.read());
          if (remote && Number.isSafeInteger(remote.revision) && remote.revision > expectedRevision && isCurrentDraft(remote, this.identity) && payloadEqual(remote.payload, payload)) {
            this.publish({ revision: remote.revision, updatedAt: remote.updatedAt, dirty: this.editVersion !== version, retryCount: 0 });
            this.persist();
            continue;
          }
          if ((remote?.revision ?? 0) !== expectedRevision) this.publish({ conflict: remote, remoteMissing: remote === null, error: '云端存在其他版本；本地修改已保留，请核对冲突。' });
        } catch (readError) {
          if (this.quarantine(readError)) return false;
          // Offline: keep the known revision and all local edits.
        }
        const message = error instanceof Error ? error.message : String((error as { message?: string })?.message ?? '');
        this.publish({ saving: false, error: this.snapshot.error ?? (message.includes('submission_period_changed') ? '填报季度已变化；修改已保留，请重新打开本季度任务。' : '云端保存失败；修改已保留，将自动重试。'), retryCount: this.snapshot.retryCount + 1 });
        return false;
      }
    }
    if (this.snapshot.quarantined) return false;
    this.publish({ saving: false, error: null });
    return true;
  }
  async resolveConflict(choice: 'local' | 'remote'): Promise<boolean> {
    // Re-read immediately: another writer may have edited since the dialog opened.
    const previouslyShown = this.snapshot.conflict;
    if (this.snapshot.quarantined || (!previouslyShown && !this.snapshot.remoteMissing)) return false;
    let remote: RemoteDraft | null;
    try { remote = await draftIO(this.transport.read()); } catch (error) { this.quarantine(error); return false; }
    if (this.snapshot.quarantined) return false;
    if ((remote?.revision ?? 0) !== (previouslyShown?.revision ?? 0)) {
      this.publish({ conflict: remote, remoteMissing: remote === null, error: '云端版本再次变化，请重新核对。' });
      return false;
    }
    if (!this.preserveVersion('conflict-local', this.snapshot.payload) || !this.preserveVersion('conflict-server', remote)) return false;
    this.editVersion++;
    this.publish({ updatedAt: choice === 'remote' ? remote?.updatedAt ?? null : this.snapshot.updatedAt, payload: choice === 'remote' ? (remote && isCurrentDraft(remote, this.identity) ? remote.payload : EMPTY()) : this.snapshot.payload, revision: remote?.revision ?? 0, dirty: choice === 'local', locallyPersisted: false, conflict: null, remoteMissing: false, error: null, loaded: true });
    this.persist();
    return true;
  }
  clearAcknowledgedLocalCopy(): boolean {
    if (this.snapshot.quarantined || this.snapshot.dirty || this.snapshot.saving || this.snapshot.conflict || this.snapshot.remoteMissing) return false;
    try {
      if (!this.storage || this.storage.getItem(this.key) !== this.lastPersisted) return false;
      this.storage.removeItem(this.key);
      this.lastPersisted = null;
    } catch { return false; }
    if (this.snapshot.locallyPersisted) this.publish({ locallyPersisted: false });
    return true;
  }
}

